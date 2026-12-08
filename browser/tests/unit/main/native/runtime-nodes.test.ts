/** A returned handle is marked as a DOM node only when the page's own realm says it is one. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markNode } from '../../../../src/main/native/runtime-nodes.ts';

/** A `perform` that answers the node probe with `name` and records what it was asked. */
function probe(name: unknown) {
  const calls: unknown[][] = [];
  const perform = async (...args: unknown[]) => (calls.push(args), { result: { type: 'string', value: name } });
  return { calls, perform };
}

test('a handle to a node gains subtype node and its interface name', async () => {
  const reply = { result: { type: 'object', objectId: 'h1' } };
  const { calls, perform } = probe('HTMLInputElement');
  await markNode(reply, perform);
  assert.deepEqual(reply.result, {
    type: 'object',
    objectId: 'h1',
    subtype: 'node',
    className: 'HTMLInputElement',
    description: 'HTMLInputElement',
  });
  assert.equal(calls[0][0], 'invoke');
  assert.equal((calls[0][1] as any).receiver, 'h1');
});
test('a handle that is not a node is left as it was', async () => {
  const reply = { result: { type: 'object', objectId: 'h1' } };
  await markNode(reply, probe('').perform);
  assert.deepEqual(reply.result, { type: 'object', objectId: 'h1' });
});
test('values with no handle, non-objects and already described handles are never probed', async () => {
  const { calls, perform } = probe('Node');
  await markNode({ result: { type: 'object', value: { a: 1 } } }, perform);
  await markNode({ result: { type: 'function', objectId: 'f' } }, perform);
  await markNode({ result: { type: 'object', objectId: 'e', subtype: 'error' } }, perform);
  await markNode({}, perform);
  assert.equal(calls.length, 0);
});
