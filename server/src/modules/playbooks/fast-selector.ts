/** Resolve strong handles with a read-only snapshot. Only the normal native click may act. */
import { handlesOf, stableId, volatileTarget, contradicts } from '../../../../browser/src/workflow/index.ts';
import { SCOPED_LOOKUP_MS, SCOPED_POLL_MS, SCOPED_TRANSIT_MS, FIND_ATTEMPTS } from './constants.ts';
import { HttpError } from '../../platform/errors.ts';
import { Status } from '../../platform/http-status.ts';

/** Restrict selectors to literal attribute values, never arbitrary CSS from a recorded page. */
function literal(attribute: string, value: string) {
  return '[' + attribute + '=' + JSON.stringify(value) + ']';
}

/** A recorded parent can disambiguate menu links with no stable href of their own. */
function parentSelector(el) {
  if (el.tag !== 'a' || !el.text) return;
  if (stableId(el.parentId)) return literal('id', el.parentId) + ' > a';
  if (stableId(el.parentUi)) return literal('data-ui-id', el.parentUi) + ' > a';
}

/** Repeated and volatile handles go through matching rather than landing on the first sibling. */
function selectorFor(el) {
  if (el.testId && !el.testIdRepeats) return literal('data-testid', el.testId);
  if (el.tag === 'a' && el.rawHref && !el.hrefRepeats && !volatileTarget(el.rawHref))
    return 'a' + literal('href', el.rawHref);
  if (stableId(el.domId)) return literal('id', el.domId);
}

/** Embed only JSON literals. Compare source text locally so hidden content never leaves the page. */
const probe = (selector: string, text: unknown, budget = 0) => `
const css = ${JSON.stringify(selector)}, label=${JSON.stringify(typeof text === 'string' ? normalized(text) : '')};
const inspect=()=>{${INSPECT}};
${budget ? poll(budget) : 'return inspect();'}`;
/** Only an absent or non-actionable control may become ready later. Do not poll past a duplicate. */
const poll = (budget: number) => `return (async()=>{
  const end=performance.now()+${budget};
  let seen=inspect();
  while(!seen.count){
    await new Promise(resolve=>setTimeout(resolve,Math.min(${SCOPED_POLL_MS},end-performance.now())));
    if(performance.now()>=end) return seen;
    seen=inspect();
  }
  return seen;
})();`;

/** Restrict the wake-up hint to links with no other recorded identity. */
export function textLinkOnly(el) {
  if (el?.tag !== 'a' || el.type !== 'link' || !el.text || typeof el.text !== 'string') return false;
  if (el.parentId || el.parentUi || el.href || el.rawHref || el.testId || el.domId) return false;
  const handles = handlesOf(el);
  return handles.length === 1 && handles[0].kind === 'text';
}

/** Only an actionable label wakes the analyzer early. The main frame cannot see all controls. */
const LINK_SIGNAL = `
for (const link of document.querySelectorAll('a')) {
  if ((link.textContent||'').trim().replace(/\\s+/g,' ').toLowerCase() !== wanted) continue;
  if (link.getClientRects().length && !link.closest('[aria-disabled="true" i]') &&
      getComputedStyle(link).visibility === 'visible') return {count:1};
}
return {count:0};`;

/** Return only readiness flags. The analyzer resolves identity, including frames and shadow roots. */
export function linkWakeup(label: string, budget: number) {
  const wanted = JSON.stringify(normalized(label).toLowerCase());
  return `const wanted=${wanted}; const inspect=()=>{${LINK_SIGNAL}}; ${poll(budget)}`;
}

/** Only read facts used to corroborate this recording. */
const HANDLE = `{
 tag, domId:el.id, text:(el.innerText??'').trim(),
 transform:style.textTransform, sourceMatches,
 ariaLabel:el.getAttribute('aria-label'),testId:el.getAttribute('data-testid'),
 name:el.getAttribute('name'),rawHref:el.getAttribute('href'),role:el.getAttribute('role'),
 placeholder:el.getAttribute('placeholder')
}`;

/** Only a unique actionable node can be pinned. Every poll resolves the selector from scratch. */
const INSPECT = `
const nodes = document.querySelectorAll(css);
if(nodes.length!==1) return {count:nodes.length};
const el=nodes[0], tag=el.localName, style=getComputedStyle(el);
const visible=el.getClientRects().length && style.visibility==='visible';
if(!visible || el.matches(':disabled') || el.closest('[aria-disabled="true" i]'))return {count:0};
const sourceMatches=!!label && (el.textContent||'').trim().replace(/\\s+/g,' ')===label;
return {count:1,url:location.href,token:window.__acReplayTarget?.(css,el),handle:${HANDLE}};`;

/** A guessed id must not overrule conflicting evidence from the recorded control. */
function verified(el, handle) {
  if (!handle || (el.tag && handle.tag !== el.tag) || contradicts(el, handle)) return false;
  if (!el.text) return true;
  if (typeof handle.text !== 'string') return false;
  const expected = normalized(el.text),
    visible = normalized(handle.text);
  return visible === expected || styledLabel(handle, expected, visible);
}

/** Ignore layout whitespace without losing distinctions in the control's label. */
const normalized = (text: string) => text.trim().replace(/\s+/g, ' ');

/** A source-text recording must also explain the entire visible label, including its CSS casing. */
function styledLabel(handle, expected: string, visible: string) {
  if (handle.sourceMatches !== true) return false;
  if (handle.transform === 'uppercase') return expected.toUpperCase() === visible;
  return handle.transform === 'lowercase' && expected.toLowerCase() === visible;
}

/** Only a pre-dispatch document swap warrants a second probe, under the original deadline. */
async function scopedProbe(selector: string, text: string, read) {
  const end = performance.now() + SCOPED_LOOKUP_MS;
  for (let attempt = 0; attempt < FIND_ATTEMPTS; attempt++) {
    const remaining = Math.ceil(end - performance.now());
    if (remaining <= SCOPED_TRANSIT_MS) break;
    const result = await readPage(read, probe(selector, text, remaining - SCOPED_TRANSIT_MS), remaining);
    if (!result.retry) return result.seen;
  }
}

const unverified = () => new HttpError(Status.CONFLICT, 'Replay stopped. Could not verify the recorded control.');

/** Timed-out reads never fall through to a less specific match. */
async function readPage(read, script: string, timeout: number) {
  try {
    return { seen: await read(script, timeout) };
  } catch (error) {
    if (detached(error)) return { retry: true };
    throw unverified();
  }
}

/** Do not treat authentication errors, generic timeouts or failed actions as a navigation. */
const detached = (error) =>
  /Native agent frame is detached|Execution context was destroyed/i.test(String(error?.message));

/** A scoped menu link may never fall through to the same text under another parent. */
export async function fastTarget(el, read) {
  const parent = parentSelector(el);
  const child = selectorFor(el);
  const selector = parent ? parent + (child ? ':is(' + child + ')' : '') : child;
  if (!selector) return;
  const seen = parent ? await scopedProbe(selector, el.text, read) : await read(probe(selector, el.text));
  return verifiedTarget(el, seen, !!parent);
}

/** A browser without a token can still use legacy matching for unscoped controls only. */
function verifiedTarget(el, seen, scoped: boolean) {
  if (seen?.count > 1) throw new HttpError(Status.CONFLICT, 'Replay stopped. More than one control matches.');
  if (seen?.count !== 1 || !/^replay:[0-9a-f]{32}$/.test(seen.token)) {
    if (scoped) throw unverified();
    return;
  }
  if (!verified(el, seen.handle)) throw new HttpError(Status.CONFLICT, 'Replay stopped. The target changed.');
  return { selector: seen.token, url: seen.url };
}
