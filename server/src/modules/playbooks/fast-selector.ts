/** Resolve strong handles with a read-only snapshot. Only the normal native click may act. */
import { stableId, volatileTarget, contradicts } from '../../../../browser/src/workflow/index.ts';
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
  return parentSelector(el);
}

/** Embed only JSON literals. Compare source text locally so hidden content never leaves the page. */
const probe = (selector: string, text: unknown) => `
const css = ${JSON.stringify(selector)}, nodes = document.querySelectorAll(css);
if(nodes.length!==1) return {count:nodes.length};
const el=nodes[0], tag=el.localName, style=getComputedStyle(el);
const visible=el.getClientRects().length && style.visibility==='visible';
if(!visible || el.matches(':disabled'))return {count:0};
const label=${JSON.stringify(typeof text === 'string' ? normalized(text) : '')};
const sourceMatches=!!label && (el.textContent||'').trim().replace(/\\s+/g,' ')===label;
return {count:1,url:location.href,token:window.__acReplayTarget?.(css,el),handle:${HANDLE}};`;

/** Only read facts used to corroborate this recording. */
const HANDLE = `{
 tag, domId:el.id, text:(el.innerText??'').trim(),
 transform:style.textTransform, sourceMatches,
 ariaLabel:el.getAttribute('aria-label'),testId:el.getAttribute('data-testid'),
 name:el.getAttribute('name'),rawHref:el.getAttribute('href'),role:el.getAttribute('role'),
 placeholder:el.getAttribute('placeholder')
}`;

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

/** Misses fall back before dispatch only. Once a click is sent its failure cannot safely be retried. */
export async function fastTarget(el, read) {
  const selector = selectorFor(el);
  if (!selector) return;
  const seen = await read(probe(selector, el.text));
  if (seen?.count > 1) throw new HttpError(Status.CONFLICT, 'Replay stopped. More than one control matches.');
  if (seen?.count !== 1 || !/^replay:[0-9a-f]{32}$/.test(seen.token)) return;
  if (!verified(el, seen.handle)) throw new HttpError(Status.CONFLICT, 'Replay stopped. The target changed.');
  return { selector: seen.token, url: seen.url };
}
