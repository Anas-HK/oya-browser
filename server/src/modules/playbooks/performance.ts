/** Isolate one classic replay's measurements, page cache and tab guard from every other request. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { HttpError } from '../../platform/errors.ts';
import { Status } from '../../platform/http-status.ts';
import { MAX_LEN, WORKFLOW_SCHEMA } from './constants.ts';

/** Milliseconds are monotonic and deliberately exclude all page and command payloads. */
const now = () => Math.round(performance.now());

/** Timings are disjoint except command time, which is part of the action that sent it. */
const counters = (step: number) => ({
  step,
  actionMs: 0,
  commandMs: 0,
  roundTripsMs: [] as number[],
  commands: 0,
  analyses: 0,
  readinessMs: 0,
  checkpointMs: 0,
});

/** Per-request scope prevents a stale element or timing leaking across simultaneous callers. */
interface Scope {
  /** Only explicitly enabled replays skip human pacing. */
  fast: boolean;
  /** One row per attempted step, never a URL, selector, action argument or secret. */
  steps: ReturnType<typeof counters>[];
  /** The most recent analysis lasts until a page-changing action. */
  analysis?: {
    /** A list of current browser handles. */
    elements: any[];
    /** Used locally for navigation detection. */
    url?: string;
  };
}

const scope = new AsyncLocalStorage<Scope>();

/** Only the replay that inspected the controls can reuse them. */
export const replayScope = () => scope.getStore();

/** Durations for browser commands issued while resolving and executing a step. */
export async function measuredCommand<T>(action: string, send: () => Promise<T>): Promise<T> {
  const step = replayScope()?.steps.at(-1);
  if (!step) return send();
  step.commands++;
  if (action === 'analyze') step.analyses++;
  return phase('commandMs', send);
}

/** Only duration counters may receive elapsed milliseconds. */
type Phase = 'commandMs' | 'actionMs' | 'readinessMs' | 'checkpointMs';

/** Time the operation separately from the readiness barrier and the checkpoint it precedes. */
export async function phase<T>(name: Phase, work: () => Promise<T>): Promise<T> {
  const step = replayScope()?.steps.at(-1);
  if (!step) return work();
  const start = now();
  try {
    return await work();
  } finally {
    recordPhase(step, name, now() - start);
  }
}

/** Preserve each replay command's round trip without recording its arguments. */
function recordPhase(step: ReturnType<typeof counters>, name: Phase, elapsed: number) {
  step[name] += elapsed;
  if (name === 'commandMs') step.roundTripsMs.push(elapsed);
}

/** Start the next measurement without retaining the playbook or browser handles. */
export function beginStep(index: number) {
  replayScope()?.steps.push(counters(index + 1));
}

/** A guard accepts the exact type returned by list_tabs, never a coercion of caller input. */
function validId(id: unknown) {
  if (typeof id === 'string') return !!id.trim() && id.length <= MAX_LEN;
  return typeof id === 'number' && Number.isSafeInteger(id) && id >= 0;
}

/** Reject invalid options before issuing any commands, including on unsupported workflow drafts. */
export function validatePacing(pb, { pacing, expectedTabId: id, expectedUrlHash: hash }) {
  if (pb.schemaVersion === WORKFLOW_SCHEMA)
    throw new HttpError(Status.BAD_REQUEST, 'Replay options require a classic playbook.');
  if (pacing !== 'performance' && pacing !== 'human')
    throw new HttpError(Status.BAD_REQUEST, 'Choose human or performance pacing.');
  if (id !== undefined && !validId(id)) throw new HttpError(Status.BAD_REQUEST, 'Invalid expected tab ID.');
  if (hash !== undefined && (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)))
    throw new HttpError(Status.BAD_REQUEST, 'Invalid expected URL hash.');
}

/** An external controller knows its exact URL but may lack the engine's internal tab ID. */
function sameUrl(tab, hash: string) {
  return typeof tab.url === 'string' && !!tab.url && createHash('sha256').update(tab.url).digest('hex') === hash;
}

const refused = () => new HttpError(Status.CONFLICT, 'Replay stopped. Could not verify the active tab.');

/** Fail closed on hidden or duplicate targets. An ID cannot disambiguate a duplicated requested URL. */
function target(tabs, id, hash) {
  if (!Array.isArray(tabs)) throw refused();
  const active = tabs.filter((t) => t?.active === true);
  const matches = tabs.filter((t) => t && (hash === undefined ? t.id === id : sameUrl(t, hash)));
  if (matches.length > 1 || active.length > 1)
    throw new HttpError(Status.CONFLICT, 'Replay stopped. More than one tab matches.');
  const tab = active[0];
  if (!tab || tab !== matches[0] || !validId(tab.id) || (id !== undefined && tab.id !== id)) throw refused();
  return tab;
}

/** An unowned tab requires live private-context authorization, followed by a new snapshot in the replay lane. */
async function guarded({ expectedTabId: id, expectedUrlHash: hash }, { list, handoff }, execute) {
  if (id === undefined && hash === undefined) return execute();
  const tab = target((await list()).tabs, id, hash);
  if (tab.yours !== false) return execute();
  if (!hash || typeof tab.id !== 'number') throw refused();
  return handoff(tab.id, hash, async () => {
    if (target((await list()).tabs, tab.id, hash).yours !== true) throw refused();
    return execute();
  });
}

/** Keep legacy responses byte-compatible. Guarded replay also confirms its effective mode. */
export async function scopedReplay(pb, options, guard, run) {
  const measured =
    options.pacing !== undefined || options.expectedTabId !== undefined || options.expectedUrlHash !== undefined;
  const pacing = options.pacing === undefined ? 'human' : options.pacing;
  if (measured) validatePacing(pb, { ...options, pacing });
  return runMeasured(options, guard, run, measured, pacing);
}

/** Start a monotonic clock before reading the active tab. */
async function runMeasured(options, guard, run, measured, pacing) {
  const state: Scope = { fast: pacing === 'performance', steps: [] };
  const start = now();
  return guarded(options, guard, async () => {
    const tabCheckMs = now() - start;
    const result = await scope.run(state, () => run());
    if (!measured) return result;
    return { ...result, pacing, timings: { tabCheckMs, totalMs: now() - start, steps: state.steps } };
  });
}
