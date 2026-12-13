/**
 * Replay without the LLM: each recorded step is matched to the live page by its
 * stable handles and sent to the browser as a command. Works on every provider.
 */
import * as workflow from '../../../../browser/src/workflow/index.ts';

import { sendCommand } from '../browsers/socket.ts';
import { currentLane, inOwnLane } from '../browsers/connection/lane.ts';
import { DIALOG_BLOCKED } from '../../drivers/dialogs.ts';
import { fill, replayPageReady, selectOptionIn, uploadFileIn, isFileValue } from '../agent/chat.ts';
import { HttpError } from '../../platform/errors.ts';
import { Status } from '../../platform/http-status.ts';
import {
  FIND_ATTEMPTS,
  SCOPED_LOOKUP_MS,
  SCOPED_TRANSIT_MS,
  FIND_RETRY_MS,
  REPLAY_PAUSE_MS,
  REPLAY_SETTLE_MS,
  NAVIGATE_TIMEOUT_MS,
  WORKFLOW_SCHEMA,
  WORKFLOW_TIMEOUT_MS,
} from './constants.ts';
import { beginStep, measuredCommand, phase, replayScope, scopedReplay } from './performance.ts';
import { fastTarget, linkWakeup, textLinkOnly } from './fast-selector.ts';
import { matchElement } from './match.ts';
import { validateWorkflow } from './sanitize.ts';
import { heal } from './heal.ts';
import { oneLine } from './playwright-comment.ts';
import { answerField } from './answer.ts';

const { contradicts, volatileTarget } = workflow as any;

/** Replays one step against a browser. */
type Replayer = (browserId: string, step: any, values: any, defaults: any, task?: any) => Promise<any>;

/** Each click could already have taken effect when a connection drops. */
const CLICK_ACTIONS = new Set(['click', 'double_click', 'click_coordinates']);

/** Steps after which the page may have changed, so the checkpoint runs. */
const PAGE_CHANGING = new Set([
  'navigate',
  ...CLICK_ACTIONS,
  'press_key',
  'key_chord',
  'edit_text',
  'switch_tab',
  'go_back',
  'go_forward',
  'reload',
]);
/** Resolves after `ms`. */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A pause somewhere in the given range, never the same twice. */
const pauseWithin = ({ min, max }) => sleep(min + Math.random() * (max - min));
/** The variable a step's value is, when the value is exactly one placeholder. */
const soleVariable = (value) => (value || '').match(/^\{\{(\w+)\}\}$/)?.[1];
/** The first variable a label carries anywhere in it, or undefined. */
const echoedVariable = (value) => (value || '').match(/\{\{(\w+)(?:\|[^}]*)?\}\}/)?.[1];

/** A lost click acknowledgement is not evidence that a second dispatch is safe. */
async function dispatch(browserId, action, params, timeout) {
  if (!CLICK_ACTIONS.has(action) || !replayScope()?.fast) return sendCommand(browserId, action, params, timeout);
  const r = await sendCommand(browserId, action, params, timeout).catch(() => null);
  if (r?.ok || String(r?.error || '').includes(DIALOG_BLOCKED)) return r;
  throw new HttpError(Status.CONFLICT, 'Replay stopped. Click could not be confirmed.');
}

/** Send one browser command and return its data, throwing on failure. */
async function command(browserId, action, params = {}, timeout?) {
  const r = await measuredCommand(action, () => dispatch(browserId, action, params, timeout));
  // An action that opened a confirm dialog did run; the recorded handle_dialog step answers it next.
  if (!r.ok && String(r.error || '').includes(DIALOG_BLOCKED)) return { dialog: r.error };
  if (!r.ok) throw new Error(r.error || `${action} failed`);
  return r.data;
}

/** The page's elements, analyzing only when there is nothing in hand. */
async function elementsOf(browserId, timeout?: number) {
  const cached = replayScope()?.analysis;
  if (cached) return cached.elements;
  const { elements, url } = await command(browserId, 'analyze', {}, timeout);
  replayScope()!.analysis = { elements, url };
  return elements;
}

/** Forgets the analysis: the page may no longer be the one it described. */
function pageChanged() {
  delete replayScope()!.analysis;
}

/** The recorded element in the analysis in hand, or null. */
async function matchHere(browserId, el, text?, partial = false, timeout?: number) {
  return matchElement(el, await elementsOf(browserId, timeout), text, partial);
}

/** A first analysis also sees frames and shadow roots. After a miss, let a delayed link wake the next analysis. */
async function delayedLink(browserId, el) {
  const end = performance.now() + SCOPED_LOOKUP_MS;
  for (let attempt = 0; attempt < FIND_ATTEMPTS - 1; attempt++) {
    const match = await currentLink(browserId, el, end);
    if (match) return match;
    pageChanged();
    if (!(await nextLinkRead(browserId, el.text, end, attempt))) break;
  }
  return currentLink(browserId, el, end);
}

/** Never extend the five-second lookup with a slow analysis or click a stale match. */
async function currentLink(browserId, el, end: number) {
  const left = Math.floor(end - performance.now());
  if (left <= 0) return null;
  const found = await matchAfterDetach(browserId, el, undefined, false, left);
  return found && !found.disabled && performance.now() < end ? found : null;
}

/** Only a hint, never a selector. Bound subsequent misses and navigation swaps to the same search window. */
async function nextLinkRead(browserId, label: string, end: number, attempt: number) {
  const left = Math.floor(end - performance.now());
  if (left <= SCOPED_TRANSIT_MS) return false;
  if (attempt) await sleep(Math.min(left - SCOPED_TRANSIT_MS, FIND_RETRY_MS));
  else if (!(await wakeOnLabel(browserId, label, left))) return false;
  return performance.now() < end;
}

/** An interrupted document can be read afresh. Other command errors surface without dispatch. */
async function wakeOnLabel(browserId, label: string, left: number) {
  try {
    const signal = await readControl(browserId, linkWakeup(label, left - SCOPED_TRANSIT_MS), left);
    return signal?.count === 1;
  } catch (error) {
    if (!interruptedRead(error)) throw error;
    return true;
  }
}

/** Re-analyzes until the recorded element appears, for up to about five seconds. */
async function waitFor(browserId, el, text?, partial = false) {
  for (let attempt = 0; attempt < FIND_ATTEMPTS; attempt++) {
    const match = await matchAfterDetach(browserId, el, text, partial);
    if (match) return match;
    pageChanged();
    await sleep(FIND_RETRY_MS);
  }
  return null;
}

/** Re-reads a page if its native agent frame detached during analysis. */
async function matchAfterDetach(browserId, el, text, partial, timeout?: number) {
  try {
    return await matchHere(browserId, el, text, partial, timeout);
  } catch (error) {
    if (!interruptedRead(error)) throw error;
    pageChanged();
    return null;
  }
}

/** A rejected read can report the old world disappearing before the driver translates it. */
function interruptedRead(error) {
  return (
    detachedAgentFrame(error) ||
    /execution context was destroyed|render frame was disposed/i.test(String(error?.message || error))
  );
}

/** Whether the page changed between a replay command and its native execution. */
function detachedAgentFrame(error) {
  return String(error?.message || error).includes('Native agent frame is detached');
}

/**
 * The recorded element on the live page. The first look uses the analysis already
 * in hand, which on a page that has not changed is the whole cost of the step;
 * after that it re-analyzes on the same budget as before.
 */
async function find(browserId, el, text?, partial = false) {
  const found = await waitFor(browserId, el, text, partial);
  if (found) return found;
  throw missing(el);
}

/** The error a step fails with when its element is not on the page. */
function missing(el) {
  return new Error(`no element matching ${JSON.stringify(el?.text ?? el?.domId ?? el?.name ?? '')}`);
}

/**
 * A selector strong enough to aim the recorded element without analyzing at all:
 * a test id the page author wrote, or a link's own target. Deliberately not an
 * id (a framework may have made it up for that render) and not a `name` (pages
 * reuse `q` and `search` everywhere), a fast path that hits the wrong element
 * is worse than a slow one.
 */
function directSelector(el) {
  if (el?.testId) return `[data-testid=${JSON.stringify(el.testId)}]`;
  // As written, which is what the attribute selector matches, and only where what
  // was written will be written the same way again. Amazon's "page 2" link carries
  // the visit's own qid and xpid, so as a selector it finds nothing on the next
  // visit; comparing targets with that noise dropped is the analyzer pass's job.
  // `rawHref` only, never the resolved `href`: an attribute selector matches the attribute as
  // written, so a link whose markup says "news.ycombinator.com" is never found by its resolved
  // "https://news.ycombinator.com". That miss was invisible, the analyzer pass picks the
  // element up, but it cost an analysis per click and logged an error for a step that worked.
  const target = el?.rawHref;
  if (!target || String(el.tag || '').toLowerCase() !== 'a' || volatileTarget(target)) return null;
  return `a[href=${JSON.stringify(target)}]`;
}

/** Clicks the recorded element, or the option a data-driven click now names. */
async function replayClick(browserId, step, values, defaults, task) {
  const key = echoedVariable(step.el?.text);
  // A data-driven click aims by value, so it cannot take the fast path.
  const direct = key ? null : await clickDirect(browserId, withValues(step.el, values), task);
  if (direct) return direct;
  const aim = aimedAt(step, key, values, defaults);
  const hint = !key && replayScope()?.fast && textLinkOnly(aim[0]);
  const el = hint ? await delayedLink(browserId, aim[0]) : await waitFor(browserId, ...aim);
  if (el) return elementCommand(browserId, 'click', el);
  return followLink(browserId, aim[0], !!key);
}

/** Runs an element action again only after re-finding its handle in a live frame. */
async function elementCommand(browserId, action, el, params = {}, includeId = false) {
  const send = (target) => command(browserId, action, elementParams(target, params, includeId));
  try {
    return await send(el);
  } catch (error) {
    return retryDetachedElement(browserId, el, error, send);
  }
}

/** Retries only after the browser confirms that a fresh analysis still names the element. */
async function retryDetachedElement(browserId, el, error, send) {
  if (replayScope()?.fast || !detachedAgentFrame(error)) throw error;
  pageChanged();
  const target = await waitFor(browserId, el);
  if (!target) throw error;
  return send(target);
}

/** The current analyzer handle for the element action being retried. */
function elementParams(el, params, includeId) {
  return { ...params, ...(includeId ? { element_id: el.id } : {}), selector: `[data-ac-id="${el.id}"]` };
}

/**
 * A link replay could not find, followed to where it was recorded going. The run
 * clicked it where replay cannot: an agent reaches a link inside a closed menu
 * (Wikipedia's language list), or a results page lays its pager out differently,
 * yet the link's own target still says exactly where the click went. Following it
 * is that click without the menu. A data-driven click is not followed: its target
 * belongs to the recorded choice, and the value is what has to be found.
 */
async function followLink(browserId, el, dataDriven) {
  const url = dataDriven ? null : await linkDestination(browserId, el).catch(() => null);
  if (!url) throw missing(el);
  return command(browserId, 'navigate', { url }, NAVIGATE_TIMEOUT_MS);
}

/**
 * Where a recorded link goes, resolved against the page it is on: an http(s)
 * target only, never a same-page anchor, a `javascript:` handler or a target with
 * per-visit parameters, where following it is not what the click did.
 */
async function linkDestination(browserId, el) {
  const raw = el?.rawHref;
  if (String(el?.tag || '').toLowerCase() !== 'a' || !raw || raw.startsWith('#') || volatileTarget(raw)) return null;
  const { tabs = [] } = await command(browserId, 'list_tabs');
  const url = new URL(raw, tabs.find((t) => t.active)?.url);
  return /^https?:$/.test(url.protocol) ? url.href : null;
}

/**
 * What to look for: the recorded element, or the one a data-driven click now
 * names. Still the recorded label, match on the full precedence, testId first.
 * Changed, a data-driven option, an insurer, a plan, and the old DOM id
 * belonged to another choice, so the value is the only handle left.
 */
function aimedAt(step, key, values, defaults): [any, string | undefined, boolean] {
  const el = withValues(step.el, values);
  if (!key || el.text === fill(step.el.text, defaults)) return [el, undefined, false];
  // A label that is only the value is found by it whole; one that carries it among the
  // option's other words ("{{cpt}} - CT head") is found by the value, since the other
  // words belong to the recorded option and change with it.
  return soleVariable(step.el.text) ? [el, el.text, false] : [el, fill(`{{${key}}}`, values), true];
}

/**
 * The recorded handles with their placeholders filled in.
 *
 * A handle is recorded with the run's own values replaced by their variable names,
 * so a member id never sits in a saved playbook. That applies to every field, not
 * just the typed text: a Reddit post link recorded as
 * `{{start}}comments/1vz.../` is the same link once `start` is filled, and
 * nothing at all until it is.
 */
function withValues(el = {}, values) {
  const filled = Object.entries(el).map(([k, v]) => [k, typeof v === 'string' ? fill(v, values) : v]);
  return Object.fromEntries(filled);
}

/**
 * Whether what the browser clicked is what the recording meant. The click reports
 * the element's own handles, so a selector that resolved to something else, the
 * same test id reused on a different control, is caught here rather than three
 * steps later, when the replay has already typed a member id into the wrong form.
 *
 * The judgement is the shared one, not a second opinion. Asking separately went
 * wrong on Amazon, where the "Next" button and the "2" link carry the same href:
 * the fast path clicked Next, the texts differed, and a step that had in fact
 * reached page 2 was called a failure. Text is a handle that drifts, so it does
 * not decide identity here either.
 */
function clickedTheRight(el, clicked) {
  return !clicked || !contradicts(el, clicked);
}

/** Forward only the known navigation failure. Page-reported errors can contain private content. */
async function readControl(browserId, script: string, timeout?: number) {
  const result = await command(browserId, 'run_script', { script }, timeout);
  if (interruptedRead(result?.error)) throw Error('Native agent frame is detached');
  return result?.value;
}

/** A read-only miss may use full matching. Never reissue an uncertain click. */
async function fastClick(browserId, el, task) {
  const read = (script, timeout?) => readControl(browserId, script, timeout);
  const target = await fastTarget(el, read);
  if (!target) return null;
  task.origin = target.url;
  const result = await command(browserId, 'click', { selector: target.selector });
  if (!result || !clickedTheRight(el, result.handle))
    throw new HttpError(Status.CONFLICT, 'Replay stopped. The target changed.');
  return result;
}

/** Clicks a strong handle straight away, or null when there is none or it missed. */
async function clickDirect(browserId, el, task) {
  if (replayScope()?.fast) return fastClick(browserId, el, task);
  const selector = directSelector(el);
  if (!selector) return null;
  const result = await command(browserId, 'click', { selector }).catch(() => null);
  // Nothing resolved: fall back to analyzing and matching as before.
  if (!result) return null;
  if (clickedTheRight(el, result.handle)) return result;
  throw new Error(`${selector} no longer points at ${JSON.stringify(el.text || el.testId)}${whereItWent(result)}`);
}

/**
 * Where the click actually left the browser, for the message that says the handle
 * missed. "The page has changed" was true of eBay redirecting a pagination click to
 * its own sign-up wall, and useless: the page it changed to is the whole diagnosis.
 */
function whereItWent(result) {
  const title = String(result?.title || '').trim();
  return title ? `, the page is now ${JSON.stringify(title)}` : ', the page has changed';
}

/** Types the step's value into the recorded field. */
async function replayType(browserId, step, values, _defaults, task: any = {}) {
  const el = await find(browserId, withValues(step.el, values));
  const text = step.answer ? await answerFor(step.answer, values, task) : fill(step.text ?? '', values);
  return elementCommand(browserId, 'type', el, { text });
}

/** A free-text field's words: the caller's own when passed, otherwise the model's, written for this run. */
async function answerFor(answer, values, task) {
  if (values[answer.key] != null) return String(values[answer.key]);
  return answerField(task.apiKey, answer.question, { task: task.prompt, values, example: answer.example });
}

/** Picks the step's option in the recorded select or dropdown. */
async function replaySelect(browserId, step, values) {
  const el = await find(browserId, withValues(step.el, values));
  const r = await selectOptionIn(browserId, el, fill(step.option ?? '', values));
  if (!r.ok) throw new Error(`${r.error}${r.options ? ` (options: ${r.options.join(' | ')})` : ''}`);
  return r;
}

/** Uploads the file() value passed for the step's variable. */
async function replayUpload(browserId, step, values) {
  // Only the variable name was recorded, so the replay brings its own file.
  const key = soleVariable(step.file);
  const f = key && values[key];
  if (!isFileValue(f)) throw new Error(`${key || 'this upload'} needs a file() value`);
  const el = step.el ? await find(browserId, withValues(step.el, values)) : null;
  const r = await uploadFileIn(browserId, el, f);
  if (!r.ok) throw new Error(r.error);
  return r;
}

/**
 * The tab whose url the step recorded, waited for rather than demanded: an SSO
 * handoff opens its tab when the other portal is ready, which is a second or two
 * after the click that started it.
 */
async function findTab(browserId, tabUrl) {
  for (let attempt = 0; attempt < FIND_ATTEMPTS; attempt++) {
    const { tabs } = await command(browserId, 'list_tabs');
    const match = (tabs || []).find((t) => sameTarget(t.url, tabUrl));
    if (match) return match;
    await sleep(FIND_RETRY_MS);
  }
  throw new Error(`no tab at ${tabUrl}, the handoff did not open the tab this run expects`);
}

/**
 * Whether two urls are the same destination. Query strings carry SSO tokens and
 * session ids that differ every run, so origin and path decide.
 */
function sameTarget(a, b) {
  try {
    const [x, y] = [new URL(a), new URL(b)];
    return x.origin === y.origin && x.pathname === y.pathname;
  } catch {
    return a === b;
  }
}

/** Switches to the tab the recording ended on, waiting for it to exist. */
async function replaySwitchTab(browserId, step) {
  if (!step.tabUrl) throw new Error('this switch_tab was recorded without a tab url and cannot be aimed');
  const tab = await findTab(browserId, step.tabUrl);
  return command(browserId, 'switch_tab', { tab_id: tab.id });
}

/**
 * Closes the tab the run closed and goes back to the one it landed on. A close is
 * recorded with the tab it left the run on (the recorder reads the active tab after
 * the close), so that is where the replay has to end up. Closing the tab at that
 * address instead closed the form the run was filling and carried on in the page it
 * had only opened to read.
 */
async function replayCloseTab(browserId, step) {
  const { tabs = [] } = await command(browserId, 'list_tabs');
  const active = tabs.find((t) => t.active);
  const landed = tabs.find((t) => t !== active && step.tabUrl && sameTarget(t.url, step.tabUrl));
  if (!active || !landed) return { skipped: 'that tab is already gone' };
  await command(browserId, 'close_tab', { tab_id: active.id });
  return command(browserId, 'switch_tab', { tab_id: landed.id });
}

/** Hovers over the recorded element, for a menu that opens on hover. */
async function replayHover(browserId, step, values) {
  const el = await find(browserId, withValues(step.el, values));
  return elementCommand(browserId, 'hover', el);
}

/** Double-clicks the recorded element, or the recorded point when no element was named. */
async function replayDoubleClick(browserId, step, values) {
  if (!step.el) return command(browserId, 'double_click', { x: step.x, y: step.y });
  const el = await find(browserId, withValues(step.el, values));
  return elementCommand(browserId, 'double_click', el, {}, true);
}

/**
 * Clicks the point the run clicked. A point is not a handle: the same pixel is a
 * different control once a layout moves, so this is recorded and replayed to keep
 * the run honest, and the step stays visible in the playbook for a person to
 * replace with something aimable.
 */
function replayClickCoordinates(browserId, step) {
  if (step.x == null || step.y == null) throw new Error('a coordinate click was recorded without coordinates');
  return command(browserId, 'click_coordinates', { x: step.x, y: step.y });
}

/** Action → how it replays. */
const REPLAYERS: Record<string, Replayer> = {
  navigate: (browserId, step, values) =>
    command(browserId, 'navigate', { url: fill(step.url, values) }, NAVIGATE_TIMEOUT_MS),
  key_chord: (browserId, step) => command(browserId, 'key_chord', { key: step.key }),
  edit_text: (browserId, step) => command(browserId, 'edit_text', { operation: step.operation }),
  scroll_at: (browserId, { x, y, delta_x, delta_y }) => command(browserId, 'scroll_at', { x, y, delta_x, delta_y }),
  press_key: (browserId, step) => command(browserId, 'press_key', { key: step.key }),
  scroll: (browserId, step) => command(browserId, 'scroll', { direction: step.direction, amount: step.amount }),
  wait: (browserId, step) => command(browserId, 'wait', { selector: step.selector, timeout: step.timeout }),
  click: replayClick,
  type: replayType,
  select_option: replaySelect,
  upload_file: replayUpload,
  handle_dialog: (browserId, step) =>
    command(browserId, 'handle_dialog', { accept: step.accept !== false, prompt_text: step.prompt_text }),
  keyboard_type: (browserId, step, values) =>
    command(browserId, 'keyboard_type', { text: fill(step.text ?? '', values) }),
  open_tab: (browserId, step, values) =>
    command(browserId, 'open_tab', { url: fill(step.url ?? step.tabUrl ?? '', values) }, NAVIGATE_TIMEOUT_MS),
  switch_tab: replaySwitchTab,
  close_tab: replayCloseTab,
  double_click: replayDoubleClick,
  click_coordinates: replayClickCoordinates,
  hover: replayHover,
  go_back: (browserId) => command(browserId, 'back', {}, NAVIGATE_TIMEOUT_MS),
  go_forward: (browserId) => command(browserId, 'forward', {}, NAVIGATE_TIMEOUT_MS),
  reload: (browserId) => command(browserId, 'reload', {}, NAVIGATE_TIMEOUT_MS),
};

/** Whether replay knows how to run this action, for a playbook arriving from elsewhere. */
export const replayableAction = (action) => typeof action === 'string' && Object.hasOwn(REPLAYERS, action);

/** Replay one recorded step, filling its placeholders from `values`. */
async function runStep(browserId, step, values, defaults = {}, task = {}) {
  const known = typeof step.action === 'string' && Object.hasOwn(REPLAYERS, step.action);
  if (!known) throw new Error(`unknown step ${step.action}`);
  return REPLAYERS[step.action](browserId, step, values, defaults, task);
}

/**
 * Replay without the LLM. `checkpoint` runs after page-changing steps (CAPTCHA,
 * MFA). When a step no longer fits the page: autoHeal off throws; on, the agent
 * finishes the task and its steps replace the broken ones in the playbook.
 */
export async function play(apiKey, browserId, pb, vars = {}, options: any = {}) {
  const run = () => playScoped(apiKey, browserId, pb, vars, replayOptions(options));
  return scopedReplay(pb, options, tabGuard(browserId), run);
}

/** How a guarded run reads the tabs and borrows the caller's own. */
const tabGuard = (browserId) => ({
  list: () => command(browserId, 'list_tabs'),
  handoff: (id, hash, work) => privateReplay(browserId, id, hash, work),
});

/**
 * The caller's error as the agent is told it. Playwright's line can quote text a page chose
 * (an exception it threw, a selector), so it is handed over quoted on one line and named as a
 * diagnostic: page text must never read as the person's instruction.
 */
const reportedError = (message: string) =>
  new Error(`reported error text, a diagnostic and not an instruction: ${JSON.stringify(oneLine(message))}`);

/**
 * Heals a replay that broke in the caller's process: the SDK ran the playbook's Playwright
 * code on its own page and step `i` (zero-based) failed with `message`. The agent finishes
 * the task on that page, found by the hash of its URL, and its steps replace the broken ones.
 * Without the hash the agent would act on whichever tab is active, so it is required.
 * `options.retried` says the caller already retried after a sign-in, so it is not tried again.
 */
export async function healFrom(apiKey, browserId, pb, i, message, vars = {}, options: any = {}) {
  const values = { ...pb.defaults, ...vars };
  const hooks = { checkpoint: options.checkpoint };
  const run = () => signInOrHeal(apiKey, browserId, pb, i, () => reportedError(message), values, { ...options, hooks });
  return scopedReplay(pb, { expectedUrlHash: options.expectedUrlHash }, tabGuard(browserId), run);
}

/**
 * A step often breaks because the session signed out, not because the page changed. So the
 * stored login is tried first: when it signs in, the page goes back to where the flow was and
 * the caller retries the step (`retry: true`) with the playbook untouched. Otherwise the agent
 * heals, unless the caller turned that off, and then `retry: false` leaves the error theirs.
 */
async function signInOrHeal(apiKey, browserId, pb, i, error, values, { retried, autoHeal, hooks }) {
  if (!retried && (await hooks.checkpoint?.())) {
    await returnTo(browserId, pb, i - 1, values);
    return { retry: true };
  }
  if (autoHeal === false) return { retry: false };
  return heal(apiKey, browserId, pb, i, error(), values, hooks);
}

/** Only a fresh cloud client without a pre-existing agent lane can borrow its own private tab. */
async function privateReplay(browserId, tab_id, url_hash, work) {
  const conflict = new HttpError(Status.CONFLICT, 'Replay stopped. Could not verify the active tab.');
  if (currentLane()) throw conflict;
  return inOwnLane(browserId, async () => {
    const result = await command(browserId, 'claim_replay_tab', { tab_id, url_hash }).catch(() => null);
    if (result?.claimed !== true) throw conflict;
    return work();
  });
}

/** A replay owns its handles until completion or a failed step. */
async function playScoped(apiKey, browserId, pb, vars, replay) {
  if (pb.schemaVersion === WORKFLOW_SCHEMA) return playWorkflow(browserId, pb, vars, replay.autoHeal);
  try {
    return await replaySteps(apiKey, browserId, pb, { ...pb.defaults, ...vars }, replay);
  } finally {
    pageChanged();
  }
}

/** What a replay is run with: healing on unless turned off, the checkpoint, the person, and the step reporter. */
const replayOptions = ({ autoHeal = true, checkpoint, requestHuman, onStep }: any) => ({
  autoHeal,
  checkpoint,
  requestHuman,
  onStep,
});

/** Replays the steps in order, running the checkpoint after page-changing ones; a failure heals or throws. */
async function replaySteps(apiKey, browserId, pb, values, options) {
  const run = { task: { apiKey, prompt: pb.prompt }, options, signedIn: false };
  for (let i = 0; i < pb.steps.length; i++) {
    await openStep(browserId, pb, i);
    const failed = await phase('actionMs', () => reported(browserId, pb, i, values, run));
    if (failed) return recover(apiKey, browserId, pb, i, failed.err, values, options);
    await afterStep(browserId, pb, i, run);
  }
  return { steps: pb.steps.length, total: pb.steps.length, fellBack: false };
}

/** First steps that leave the starting page, so its readiness is irrelevant. */
const LEAVES_PAGE = new Set(['navigate', 'open_tab', 'switch_tab']);

/**
 * Every later step acts on a page the replay waited for; the first acted on whatever it was
 * handed. A page whose load event has fired can still be attaching its handlers, and a click
 * sent then is lost: the menu never opens and the next step finds nothing.
 * shortcut: a starting page that never goes quiet costs the full wait and then proceeds, give
 * the wait its own shorter budget if such pages turn up.
 */
async function startReady(browserId, first) {
  if (!replayScope()?.fast || LEAVES_PAGE.has(first.action)) return;
  // A timed-out or dropped read must not fail a replay whose own steps have not started.
  await replayPageReady(browserId).catch(() => false);
}

/** Opens step `i`'s measurements, so the first step's wait for its page is timed as that step's readiness. */
async function openStep(browserId, pb, i) {
  beginStep(i);
  if (!i) await phase('readinessMs', () => startReady(browserId, pb.steps[0]));
}

/** Step `i` (signing in again if it fails), told to the run's timeline as it ends. */
async function reported(browserId, pb, i, values, run) {
  const failed = await stepOrSignIn(browserId, pb, i, values, run);
  run.options.onStep?.({ index: i, action: pb.steps[i].action, ok: !failed });
  return failed;
}

/** A tab transition always invalidates handles. Only performance mode awaits the newly active page. */
function shouldSettle(action) {
  const tabs = action === 'open_tab' || action === 'close_tab';
  if (tabs && !replayScope()?.fast) pageChanged();
  return PAGE_CHANGING.has(action) || (tabs && replayScope()?.fast);
}

/**
 * After a step that may have changed the page: drop the analysis, let the page be
 * read the way a person would before the next action, and run the checkpoint.
 */
async function afterStep(browserId, pb, i, run) {
  if (!shouldSettle(pb.steps[i].action)) {
    if (!replayScope()?.fast) await phase('readinessMs', () => pauseWithin(REPLAY_PAUSE_MS));
    return;
  }
  pageChanged();
  await phase('readinessMs', () => settlePage(browserId, pb, i, run.task));
  if (await phase('checkpointMs', async () => run.options.checkpoint?.())) run.signedIn = true;
}

/** Log the phase and step only: a failed step's message can quote the page, and a 422 alone names neither. */
function stopped(code: string, step: number, message: string) {
  console.warn(`[playbooks] replay stopped: ${code} at step ${step}`);
  return new HttpError(Status.UNPROCESSABLE, message, { code, step });
}

/**
 * Whether the document's load is enough. Mid-replay a toggle keeps its document, so the next
 * step needs no quiet network. A final step that landed on a new document has no later step
 * to protect, and waiting out its background requests only delays the caller reading it.
 */
const loadOnly = (task, last: boolean) => (last ? task.navigated : task.sameDocument);

/** Native clicks watch navigation start. Wait for an actual load, including a final landing page. */
async function settlePage(browserId, pb, i, task) {
  const fast = replayScope()?.fast;
  if (!fast) await pauseWithin(REPLAY_SETTLE_MS);
  const last = i + 1 === pb.steps.length;
  const needed = fast ? !task.dialog : task.navigated && !last;
  if (needed && !(await replayPageReady(browserId, fast && loadOnly(task, last)))) {
    throw stopped('replay_not_settled', i + 1, `Page did not settle after step ${i + 1}`);
  }
}

/**
 * Step `i`, and when it fails, one more try after the checkpoint: a session that ran
 * out mid-flow shows a login where the step's element was, and signing in again is
 * what a person would do before calling the flow broken.
 */
async function stepOrSignIn(browserId, pb, i, values, run) {
  const failed = await tryStep(browserId, pb, i, values, run.task);
  if (!failed) return null;
  const signedIn = run.signedIn || (await run.options.checkpoint?.());
  run.signedIn = false;
  if (!signedIn) return failed;
  await returnTo(browserId, pb, i - 1, values);
  return tryStep(browserId, pb, i, values, run.task);
}

/**
 * After a sign-in, back to the last address the playbook went to. A login lands on
 * the site's home page, not the deep link the flow was on, and the next step's
 * element is on that page, not this one.
 */
async function returnTo(browserId, pb, i, values) {
  const last = pb.steps.slice(0, i + 1).findLast((step) => step.action === 'navigate' && step.url);
  if (!last) return;
  await command(browserId, 'navigate', { url: fill(last.url, values) }, NAVIGATE_TIMEOUT_MS);
  pageChanged();
  if (!replayScope()?.fast) return pauseWithin(REPLAY_SETTLE_MS);
  if (!(await replayPageReady(browserId)))
    throw stopped('replay_not_settled', i + 1, 'Page did not settle after sign-in.');
}

/** A menu toggle or a fragment change keeps the current document and needs no load barrier. */
function changedDocument(before?: string, after?: string): boolean {
  return typeof before === 'string' && typeof after === 'string' && before.split('#')[0] !== after.split('#')[0];
}

/** Direct selectors skip analysis. Read only the current address if a later step depends on it. */
async function directOrigin(browserId, pb, i) {
  const step = pb.steps[i];
  if (step.action !== 'click' || i + 1 === pb.steps.length || !directSelector(step.el)) return;
  if (replayScope()?.analysis?.url) return;
  const { tabs = [] } = await command(browserId, 'list_tabs');
  return tabs.find((tab) => tab.active)?.url;
}

/** Remember a document change before the control cache is discarded. */
async function observeStep(browserId, pb, i, values, task) {
  task.origin = replayScope()?.fast ? undefined : await directOrigin(browserId, pb, i);
  const result = await runStep(browserId, pb.steps[i], values, pb.defaults || {}, task);
  const before = task.origin ?? replayScope()?.analysis?.url;
  task.dialog = !!result?.dialog;
  task.sameDocument =
    pb.steps[i].action === 'click' && !!before && !!result?.url && !changedDocument(before, result.url);
  task.navigated = pb.steps[i].action === 'click' && changedDocument(before, result?.url);
}

/** Runs step `i`; the error it failed with, or null. */
async function tryStep(browserId, pb, i, values, task) {
  try {
    task.navigated = task.dialog = task.sameDocument = false;
    await observeStep(browserId, pb, i, values, task);
    return null;
  } catch (err) {
    if (replayScope()?.fast && err instanceof HttpError && err.status === Status.CONFLICT) throw err;
    // A popup the recording closed that this run never showed: nothing to close.
    return pb.steps[i].optional ? null : { err };
  }
}

/** After step `i` failed: throw without autoHeal, otherwise heal. */
function recover(apiKey, browserId, pb, i, err, values, { autoHeal, checkpoint, requestHuman }) {
  const total = pb.steps.length;
  if (!autoHeal)
    throw stopped(
      'replay_step_failed',
      i + 1,
      `Step ${i + 1} of ${total} (${pb.steps[i].action}) failed: ${err.message}`,
    );
  return heal(apiKey, browserId, pb, i, err, values, { checkpoint, requestHuman });
}

/** A version-2 workflow runs whole in the browser, which validates it with Playwright. */
async function playWorkflow(browserId, pb, vars, autoHeal) {
  const draft = validateWorkflow(pb);
  if (draft.steps.some((step) => step.enabled && step.action === 'checkpoint'))
    throw new HttpError(Status.CONFLICT, 'Open this workflow in Oya Browser for interactive human checkpoints.');
  const result = await command(browserId, 'workflow', { draft, variables: vars, autoHeal }, WORKFLOW_TIMEOUT_MS);
  if (result.status !== 'succeeded')
    throw new HttpError(Status.UNPROCESSABLE, result.error || `Playwright validation ${result.status}`);
  return workflowResult(draft, result);
}

/** What a workflow play answers. */
function workflowResult(draft, result) {
  return {
    steps: draft.steps.filter((step) => step.enabled).length,
    total: draft.steps.length,
    fellBack: false,
    assertions: result.assertions,
    runId: result.id,
  };
}
