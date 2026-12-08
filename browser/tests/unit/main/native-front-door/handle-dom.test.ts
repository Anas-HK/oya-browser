/** Handle-based DOM methods are answered natively only in the native Runtime mode. */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { servedByHandle, domByHandle } from '../../../../src/main/native-front-door/handle-dom.ts';

afterEach(() => {
  delete process.env.OYA_CDP_NATIVE_RUNTIME;
});

/** A backend whose native invocation answers `reply`, recording what it was asked. */
function backend(reply: object) {
  const calls: unknown[][] = [];
  const execute = async (...args: unknown[]) => (calls.push(args), reply);
  return { calls, backend: { execute } as any };
}
/** A command for `method` on handle h1. */
const command = (method: string) => ({ id: 1, method, params: { objectId: 'h1' } });

test('outside the mode no DOM method is served by handle', () => {
  assert.equal(servedByHandle('DOM.getContentQuads', { objectId: 'h1' }), false);
});
test('in the mode only the three handle methods with an objectId are served', () => {
  process.env.OYA_CDP_NATIVE_RUNTIME = '1';
  for (const method of ['DOM.scrollIntoViewIfNeeded', 'DOM.getContentQuads', 'DOM.getBoxModel'])
    assert.equal(servedByHandle(method, { objectId: 'h1' }), true, method);
  assert.equal(servedByHandle('DOM.getContentQuads', { nodeId: 3 }), false);
  assert.equal(servedByHandle('DOM.describeNode', { objectId: 'h1' }), false);
});
test('the method runs as a by-value native invocation on the exact handle and answers its reply', async () => {
  const f = backend({ result: { value: { quads: [[0, 0, 1, 0, 1, 1, 0, 1]] } } });
  assert.deepEqual(await domByHandle(f.backend, 'tab', command('DOM.getContentQuads')), {
    quads: [[0, 0, 1, 0, 1, 1, 0, 1]],
  });
  const [target, operation, params] = f.calls[0] as [string, string, Record<string, unknown>];
  assert.deepEqual([target, operation, params.objectId, params.returnByValue], ['tab', 'runtime:invoke', 'h1', true]);
});
test('an error the function reports is raised with its own wording', async () => {
  const f = backend({ result: { value: { error: 'Node is detached from document' } } });
  await assert.rejects(domByHandle(f.backend, 'tab', command('DOM.scrollIntoViewIfNeeded')), /detached/);
});
test('a thrown or empty reply is raised, never answered as success', async () => {
  for (const reply of [{ exceptionDetails: {} }, {}])
    await assert.rejects(domByHandle(backend(reply).backend, 'tab', command('DOM.getBoxModel')), /unavailable/);
});
