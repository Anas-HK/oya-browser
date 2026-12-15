/** Translate exact frame IDs in JSON trees without serializing unchanged file bodies or page text. */

/** Protocol objects and arrays expose their children through own enumerable string keys. */
type Container = Record<string, unknown>;

/** Only JSON containers have descendants. The wire cannot carry cycles. */
function container(value: unknown): value is Container {
  return value !== null && typeof value === 'object';
}

/** Check values directly so a large array never needs a list of index strings. */
function scan(node: Container, id: string, pending: Container[]): boolean {
  const array = Array.isArray(node);
  for (const item of array ? node : Object.keys(node)) {
    if (!array && item === id) return true;
    const child = array ? item : node[item];
    if (child === id) return true;
    if (container(child)) pending.push(child);
  }
  return false;
}

/** A stack keeps deeply nested protocol data off the JavaScript call stack. */
function containsId(root: Container, id: string): boolean {
  const pending = [root];
  while (pending.length) {
    if (scan(pending.pop()!, id, pending)) return true;
  }
  return false;
}

/** Each entry pairs the original fields with their new owner. */
type Pending = [Container, Container][];

/** Allocate copies only on a match, since multiple connections can observe the same source event. */
function copyOf(source: Container, pending: Pending): Container {
  const copy = (Array.isArray(source) ? [] : {}) as Container;
  pending.push([source, copy]);
  return copy;
}

/** Preserve JSON key order and last-key-wins behavior, including a literal __proto__ field. */
function put(copy: Container, key: string, value: unknown): void {
  if (key === '__proto__')
    Object.defineProperty(copy, key, { value, enumerable: true, writable: true, configurable: true });
  else copy[key] = value;
}

/** Array indices are positions, never frame names. Preserve last-key-wins for object keys. */
function copyFields(pair: [Container, Container], pending: Pending, from: string, to: string): void {
  const [source, copy] = pair;
  const field = (child: unknown) => (container(child) ? copyOf(child, pending) : child === from ? to : child);
  if (Array.isArray(source) && Array.isArray(copy)) {
    for (const child of source) copy.push(field(child));
  } else {
    for (const key of Object.keys(source)) put(copy, key === from ? to : key, field(source[key]));
  }
}

/** Only complete string values and object keys name a frame. Leave quoted substrings in user text alone. */
function translate(root: Container, from: string, to: string): Container {
  const pending: Pending = [];
  const result = copyOf(root, pending);
  while (pending.length) copyFields(pending.pop()!, pending, from, to);
  return result;
}

/** Keep the common no-match path allocation-light on commands, replies and events. */
export function swapId<T>(value: T, from: string, to: string): T {
  if (!from || from === to) return value;
  if (value === from) return to as T;
  if (!container(value) || !containsId(value, from)) return value;
  return translate(value, from, to) as T;
}
