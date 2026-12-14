/**
 * Human takeover: operators request, acquire, renew, release and return a
 * browser's control, and agent commands are admitted only while the agent has it.
 */
import { Status } from '../../../platform/http-status.ts';
import { fault, instanceId, stamp } from './model.ts';
import { ownSession } from './sessions.ts';
import { COMMAND_RECHECK_MS, HUMAN_CONTROL_MS, TAKEOVER_REQUEST_MS } from './constants.ts';

/** A handler's answer when control is already where the action would put it. */
const UNCHANGED = Symbol('unchanged');

/** Whether a live human hold belongs to someone other than `holder`. */
const heldByOther = (c, holder) => c.mode === 'human' && c.expiresAt > stamp() && c.holder !== holder;
/** Refusal while another operator holds the browser. */
const busy = (message = 'Another operator has control') => fault('control_busy', message);

/** Ask for control: pause the agent briefly while the operator's page connects. */
function request(x, holder) {
  if (heldByOther(x.control, holder)) throw busy();
  if (x.control.mode !== 'human' || x.control.expiresAt <= stamp())
    x.control = { mode: 'paused', holder, takeover: true, expiresAt: stamp() + TAKEOVER_REQUEST_MS };
}

/** Extend the holder's human control. */
function renew(x, holder) {
  if (x.control.mode !== 'human' || x.control.holder !== holder || x.control.expiresAt <= stamp())
    throw busy('Human control has expired or changed');
  x.control.expiresAt = stamp() + HUMAN_CONTROL_MS;
}

/** Hand control back to the agent; only the current operator may. */
function giveBack(x, holder) {
  if (x.control.mode === 'agent') return UNCHANGED;
  if (x.control.holder !== holder || !['human', 'paused'].includes(x.control.mode))
    throw busy('Only the current operator can return control');
  x.control = { mode: 'agent' };
}

/** Take human control once in-flight commands settle; `force` takes it from another operator. */
function acquire(x, holder, force) {
  if (x.inFlight > 0) throw fault('commands_pending', 'In-flight commands must settle before takeover');
  if (!force && heldByOther(x.control, holder)) throw busy();
  x.control = { mode: 'human', holder, expiresAt: stamp() + HUMAN_CONTROL_MS };
}

/** Let go of human control, leaving the agent paused. */
function release(x, holder) {
  if (x.control.mode === 'human' && x.control.holder !== holder) throw busy();
  x.control = { mode: 'paused' };
}

/** Give the agent control again, once no human holds it. */
function resume(x) {
  if (x.control.mode === 'human' && x.control.expiresAt > stamp()) throw busy('Human control must be released first');
  x.control = { mode: 'agent' };
}

/** Each takeover action's handler. */
const ACTIONS = { request, renew, return: giveBack, acquire, release, resume };

/** The handler for `action`; 400 for an unknown one. */
function handlerFor(action) {
  if (!Object.hasOwn(ACTIONS, action))
    throw fault('invalid_action', 'Use acquire, release, or resume', Status.BAD_REQUEST);
  return ACTIONS[action];
}

/** Refuse unless the session is ready and no other operator is mid-takeover. */
function assertTakeable(x, holder) {
  if (x.state !== 'ready') throw fault('not_ready', 'Session must be ready');
  if (x.control.takeover && x.control.expiresAt > stamp() && x.control.holder !== holder)
    throw busy('Another operator is taking control');
}

/** The takeover transaction: apply the action, stamp a new revision and announce the new mode. */
async function applyTakeover(tx, key, id, action, holder, force) {
  const x = await ownSession(tx, key, id);
  const revision = Math.max(stamp(), (x.control.revision || 0) + 1);
  assertTakeable(x, holder);
  if (handlerFor(action)(x, holder, force) === UNCHANGED) return x.control;
  x.control.revision = revision;
  tx.emit(x.project, `control.${x.control.mode}`, id);
  return x.control;
}

/**
 * `force` takes the browser from whoever is holding it. The hold exists so two
 * operators do not fight over one page, not to lock out the project that owns it:
 * a tab that closed without releasing, or a lease renewed by a forgotten dialog,
 * otherwise blocks its owner for five minutes with nothing they can do about it.
 */
export async function takeover(store, key, id, action, holder, { force = false } = {}) {
  // Before as well as after: commands arriving while the change is being saved ask the store too.
  recheckCommands(store, id);
  try {
    return await store.transact((tx) => applyTakeover(tx, key, id, action, holder, force));
  } finally {
    recheckCommands(store, id);
  }
}

/** The next agent command on `id` asks the store again, so a change made here refuses it with no gap. */
export function recheckCommands(store, id) {
  changes(store).set(id, changeOf(store, id) + 1);
  const burst = bursts(store).get(id);
  if (burst) burst.checkedAt = 0;
}

/**
 * A run of agent commands on one session that this process holds a single store slot for. Each
 * store admission is two writes on one row, and Playwright sends commands in bursts, so a slot per
 * command made every command wait on the database. One slot still blocks takeover until the last
 * command of the burst settles.
 */
type Burst = {
  /** The store slot the burst holds. */
  fence: number;
  /** Its commands not yet settled. */
  count: number;
  /** When the store last admitted one of them; 0 makes the next command ask again. */
  checkedAt: number;
};
/** Bursts by session id, per store, so one store's slots are never counted against another's. */
const BURSTS = new WeakMap<object, Map<string, Burst>>();
const bursts = (store) => BURSTS.get(store) ?? BURSTS.set(store, new Map()).get(store)!;
/**
 * How many control changes this process has made to each session. An admission the store answered
 * after a change began was decided on the control from before it, so it vouches for no later command.
 */
const CHANGES = new WeakMap<object, Map<string, number>>();
const changes = (store) => CHANGES.get(store) ?? CHANGES.set(store, new Map()).get(store)!;
const changeOf = (store, id) => changes(store).get(id) ?? 0;

/** Admit a browser command under the current control mode. Returns the function that settles it; calling it twice is harmless. */
export async function beginCommand(store, id, holder = null) {
  const vouched = bursts(store).get(id);
  if (holder === null && vouched?.count && Date.now() - vouched.checkedAt < COMMAND_RECHECK_MS)
    return joinBurst(store, id, vouched);
  const asked = changeOf(store, id);
  const fence = await store.beginCommand(id, holder, instanceId);
  // A human's commands and an unknown session's keep one store slot each, as before.
  if (holder !== null || fence == null) return settleOnce(() => store.finishCommand(id, fence));
  return admitted(store, id, fence, changeOf(store, id) === asked ? Date.now() : 0);
}

/**
 * An agent command the store just admitted on slot `fence`: it starts a burst, or moves the open
 * one onto that slot. `checkedAt` is 0 when control changed while the store answered.
 */
async function admitted(store, id, fence, checkedAt) {
  // Read again: the burst may have ended, or begun, while the store answered.
  const open = bursts(store).get(id);
  if (!open?.count) return joinBurst(store, id, newBurst(store, id, fence, checkedAt));
  // The new slot is taken before the old one is given back, so the store never sees none in flight;
  // this command joins first, so the burst cannot end and give back the new slot meanwhile.
  const old = open.fence;
  Object.assign(open, { fence, checkedAt });
  const settle = joinBurst(store, id, open);
  // A slot that could not be given back is left to the fence, as one per command was before; the
  // command still gets its settle, or the burst would never end and takeover would wait forever.
  await store.finishCommand(id, old).catch(() => {});
  return settle;
}

/** A burst held on the store slot `fence`. */
function newBurst(store, id, fence, checkedAt): Burst {
  const burst = { fence, count: 0, checkedAt };
  bursts(store).set(id, burst);
  return burst;
}

/** One more command in `burst`; the last to settle gives the store slot back. */
function joinBurst(store, id, burst: Burst) {
  burst.count += 1;
  return settleOnce(async () => {
    burst.count -= 1;
    if (burst.count) return;
    if (bursts(store).get(id) === burst) bursts(store).delete(id);
    await store.finishCommand(id, burst.fence);
  });
}

/** `settle`, made harmless to call twice. */
function settleOnce(settle) {
  let ended = false;
  return async () => {
    if (ended) return;
    ended = true;
    await settle();
  };
}
