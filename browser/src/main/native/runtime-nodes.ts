/**
 * Native Runtime mode only: marks a returned object handle as a DOM node. The native engine
 * describes every object as a plain object; a CDP client decides from `subtype: "node"` whether a
 * handle is an element it may click or fill, and without it Playwright retries until it times out.
 * One extra native call per returned object handle, which is why this is not done outside the mode.
 */
import type { RuntimeReply } from './runtime-types.ts';

/**
 * Answers the node's interface name, or '' when the receiver is not a Node of its own document's
 * realm. A custom element made from an anonymous class has no name, so it answers plain "Node".
 */
const NODE_NAME = `function () { return typeof Node === 'function' && this instanceof Node ? this.constructor.name || 'Node' : ''; }`;

/** A remote object descriptor, as far as this file reads and writes it. */
interface Remote {
  /** The value's type. */
  type?: string;
  /** Its handle, when it is not returned by value. */
  objectId?: string;
  /** What kind of object; set here for nodes. */
  subtype?: string;
  /** Its interface name; set here for nodes. */
  className?: string;
  /** How a client prints it; set here for nodes. */
  description?: string;
  /** A by-value result. */
  value?: unknown;
}

/** Runs one native operation in the reply's own context. */
type Perform = (operation: string, params: object) => Promise<RuntimeReply>;

/** Adds `subtype: "node"` and the interface name to `reply` when its result is a handle to a DOM node. */
export async function markNode(reply: RuntimeReply, perform: Perform): Promise<void> {
  const remote = reply.result as Remote | undefined;
  if (!remote || remote.type !== 'object' || !remote.objectId || remote.subtype) return;
  const probe = await perform('invoke', { source: NODE_NAME, receiver: remote.objectId, byValue: true, arguments: [] });
  const name = (probe.result as Remote | undefined)?.value;
  if (typeof name === 'string' && name) Object.assign(remote, { subtype: 'node', className: name, description: name });
}
