/**
 * Native Runtime mode only: the three DOM methods a client calls on an element handle before it
 * clicks or types (scroll into view, content quads, box model), answered by invoking a fixed
 * function on the native handle. The tab's debugger cannot serve them here, because it has never
 * seen a handle the native runtime issued ("Invalid remote object id"). Main frame only: a handle
 * in a child frame would need the frame's offset, and child frames are not served in this mode yet.
 */
import { nativeRuntimeMode } from '../native/index.ts';
import type { NativeBackend, NativeCommand } from './types.ts';

/** What every function answers for a node that left the document; the wording clients match on. */
const DETACHED = `if (!this.isConnected) return { error: 'Node is detached from document' };`;
/** What every function answers for a node with no box (a text node, a comment). */
const NO_LAYOUT = `if (typeof this.getBoundingClientRect !== 'function') return { error: 'Node does not have a layout object' };`;
/** A rectangle as the protocol's quad: four corners, clockwise from the top left. */
const QUAD = `const quad = (r) => [r.left, r.top, r.right, r.top, r.right, r.bottom, r.left, r.bottom];`;

/** The function each method runs with the handle as `this`; each answers its reply, or `{ error }`. */
const SOURCES: Record<string, string> = {
  'DOM.scrollIntoViewIfNeeded': `function () { ${DETACHED} ${NO_LAYOUT}
    if (typeof this.scrollIntoViewIfNeeded === 'function') this.scrollIntoViewIfNeeded(true);
    else this.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    return {}; }`,
  'DOM.getContentQuads': `function () { ${DETACHED} ${NO_LAYOUT} ${QUAD}
    return { quads: Array.from(this.getClientRects()).filter((r) => r.width && r.height).map(quad) }; }`,
  'DOM.getBoxModel': `function () { ${DETACHED} ${NO_LAYOUT} ${QUAD}
    const r = this.getBoundingClientRect(); const q = quad(r);
    return { model: { content: q, padding: q, border: q, margin: q, width: Math.round(r.width), height: Math.round(r.height) } }; }`,
};

/** What a by-value native invocation answers, as far as this file reads it. */
interface Invoked {
  /** The function's return value. */
  result?: { /** The serialized value. */ value?: Record<string, unknown> };
  /** Present when the function threw. */
  exceptionDetails?: object;
}

/** Whether `command` is one of the handle methods this mode answers natively. */
export function servedByHandle(method: string, params: Record<string, unknown>): boolean {
  return nativeRuntimeMode() && Object.hasOwn(SOURCES, method) && typeof params.objectId === 'string';
}

/** Runs the method's function on the handle and answers its reply; a reported error is raised as the method's error. */
export async function domByHandle(backend: NativeBackend, target: string, command: NativeCommand): Promise<object> {
  const source = SOURCES[command.method];
  const params = { functionDeclaration: source, objectId: command.params.objectId, returnByValue: true };
  return answered((await backend.execute(target, 'runtime:invoke', params)) as Invoked);
}

/** The function's reply, or the error it reported or threw. */
function answered(reply: Invoked): object {
  const value = reply.result?.value;
  if (reply.exceptionDetails || !value) throw Error('Node is unavailable');
  if (typeof value.error === 'string') throw Error(value.error);
  return value;
}
