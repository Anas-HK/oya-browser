/**
 * What every page action shares: how an element id becomes a selector, what the
 * model hears when an id has gone, and the page an action left behind.
 */
import { sendCommand } from '../browsers/socket.ts';
import { elementsOf, setElements } from './recorder.ts';
import { analysisText } from './element-index.ts';
import { changeNote, coverGrew, documentOf, hasChanged, noteAnalysis, pageUrl } from './changes.ts';
import { replayPageReady } from './page-tool-handlers.ts';
import { CLICK_RECHECK_MS, CLICK_RECHECK_POLL_MS, COVER_WAIT_MS, PAGE_FORMAT } from './constants.ts';

/** What the model is told when an element id is not in the latest analysis. */
export const ELEMENT_GONE = 'Error: Element not found. Call analyze_page and use a current id.';

/** Said in place of the element index when the page is the one the model already has. */
const UNCHANGED = 'The elements are the ones you already have: the ids you were given still work.';

/** Whether the page carries the same elements, by id and label, as the ones the model holds. */
function sameElements(browserId: string, elements: any[]) {
  const held = elementsOf(browserId);
  if (!held?.length || held.length !== elements.length) return false;
  return elements.every(
    (e, i) => e.id === held[i].id && (e.text || e.name || '') === (held[i].text || held[i].name || ''),
  );
}

/** The page as the analyzer reads it now. */
const analyze = (browserId) => sendCommand(browserId, 'analyze', { format: PAGE_FORMAT });

/**
 * The page an action left behind. One that should have moved and has not yet is
 * read once more after a moment: a link that opens a new tab, or a form that posts
 * to its server and redraws, lands just after the first look, and "nothing changed"
 * then sent the model to click again, or submit twice. It is read every
 * CLICK_RECHECK_POLL_MS until it moves, for no longer than CLICK_RECHECK_MS in all.
 */
async function settledPage(browserId, expected) {
  let r = await analyze(browserId);
  if (!expected) return r;
  // Counted from after the first read, as the one fixed wait was, so a slow first read still gets another look.
  const deadline = Date.now() + CLICK_RECHECK_MS;
  // The deadline counts the reads too, so a slow page is read fewer times, and never for longer than before.
  while (r.ok && !hasChanged(browserId, r.data) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(CLICK_RECHECK_POLL_MS, deadline - Date.now())));
    r = await analyze(browserId);
  }
  return r.ok && coverGrew(browserId, r.data) ? uncovered(browserId, r) : r;
}

/**
 * The page once what covered it has had time to go: a filter applied to a grid draws a loading mask first,
 * and the model, shown the page under it, read "no records" and went looking elsewhere. A cover that stays
 * (an open menu, a dialog) costs one quiet moment and a second read.
 */
async function uncovered(browserId, covered) {
  await replayPageReady(browserId, false, COVER_WAIT_MS);
  const r = await analyze(browserId);
  return r.ok ? r : covered;
}

/**
 * Whether the action landed on a document the model has not read: another address than the last
 * page it was shown, or any page when a run has shown it none yet (its opening navigate).
 * Asked before the change note remembers the new page.
 */
function arrivedElsewhere(browserId: string, data): boolean {
  const before = pageUrl(browserId);
  const after = data?.facts?.url;
  return !!after && (!before || documentOf(before) !== documentOf(after));
}

/** The CSS selector for an element id from the latest analysis. */
export const byId = (elementId) => `[data-ac-id="${elementId}"]`;

/**
 * The page an action left behind, added to what the action says, with what it
 * changed (changes.ts). Without it the model must call analyze_page after every
 * click merely to learn the new ids, which costs a round trip and a whole page.
 * On the same page the elements alone are sent: they are short and are what it
 * needs to act again. On a page it has just arrived at, the words come too: it
 * has read none of them, and a total, a message or an answer that is not an
 * element otherwise costs it another call, or several scripts, to find.
 * `expected` says the action should visibly change the page.
 */
export async function withControls(browserId, said, expected = false) {
  const r = await settledPage(browserId, expected);
  if (!r.ok) return said;
  if (!r.data?.elements?.length) return wordsOnly(browserId, said, r.data);
  // Both asked before the page is remembered: they compare it with the one the model holds.
  const same = sameElements(browserId, r.data.elements);
  const arrived = arrivedElsewhere(browserId, r.data);
  setElements(browserId, r.data.elements, r.data.modal);
  const change = changeNote(browserId, r.data, expected);
  return `${said}${change ? `. ${change}` : ''}\n\n${leftBehind(r.data, same, arrived)}`;
}

/**
 * A page with nothing to act on: its words when the model has just arrived at it, since they are
 * all it has, and otherwise what the action said alone. The elements the model holds are left as
 * they are: a read that came back empty mid-load must not cost it the ids it is working with.
 */
function wordsOnly(browserId: string, said: string, data) {
  if (!arrivedElsewhere(browserId, data)) return said;
  noteAnalysis(browserId, data);
  return `${said}\n\n${analysisText(data, { content: true })}`;
}

/**
 * The page as the model is told it. One that did not move leaves every id where it was, so sending
 * the index again buys the model nothing and costs it the whole list on every later turn.
 */
const leftBehind = (data, same: boolean, arrived: boolean) =>
  same && !arrived ? UNCHANGED : analysisText(data, { content: arrived });
