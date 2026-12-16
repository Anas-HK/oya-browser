/** Recovery after interrupted release probes must never reap an assignment or a replacement. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isolated, reap } from '../k8s/warm-pool/release/workers.mjs';
import { PODS } from '../k8s/warm-pool/release/limits.mjs';

const now = Date.parse('2026-02-01T01:00:00Z');
function orphan() {
  const pod = isolated({ image: 'example' });
  Object.assign(pod.metadata, { uid: 'probe-id', resourceVersion: '2', creationTimestamp: '2026-02-01T00:00:00Z' });
  return pod;
}

for (const [name, change] of Object.entries({
  active: (meta) => (meta.creationTimestamp = new Date(now).toISOString()),
  claimed: (meta) => (meta.labels['oya-warm'] = 'claimed'),
  assigned: (meta) => (meta.labels['oya-owner'] = 'owner'),
  adopted: (meta) => (meta.ownerReferences = [{ uid: 'controller' }]),
  unrelated: (meta) => (meta.name = 'other'),
}))
  test('preserves ' + name + ' probes', async () => {
    const pod = orphan();
    change(pod.metadata);
    await reap(async (method, path) => {
      assert.equal(method, 'GET');
      assert.equal(path, PODS + '?labelSelector=oya-release-check');
      return { items: [pod] };
    }, now);
  });

test('a different UID on the confirmation read prevents deletion', async () => {
  const found = orphan();
  const live = structuredClone(found);
  live.metadata.uid = 'replacement';
  const calls = [];
  await assert.rejects(
    reap(async (method, path) => {
      calls.push(method);
      return path.includes('?') ? { items: [found] } : live;
    }, now),
  );
  assert.deepEqual(calls, ['GET', 'GET']);
});
