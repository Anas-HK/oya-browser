/** Reject stale standby routes in either rollout direction before the one-time enrollment. */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { standby, reusable } from '../../../../../src/drivers/sandbox/workers/warm/worker.ts';

const plain = { image: 'oya:test', ttlMinutes: 60 };
const routed = { ...plain, workerRouteSecret: 'oya-route-' + 'a'.repeat(32) };

/** A ready pod with a real standby template and no credentials. */
function idle(config) {
  const pod = standby(config, 'oya-warm-fixture');
  const metadata = { ...pod.metadata, creationTimestamp: new Date().toISOString() };
  const status = { phase: 'Running', conditions: [{ type: 'Ready', status: 'True' }] };
  return { ...pod, metadata, status };
}

it('retains the current private route without leaking it to unconfigured workers', () => {
  assert.equal(reusable(idle(routed), routed), true);
  assert.equal(reusable(idle(plain), plain), true);
  assert.equal(reusable(idle(routed), plain), false);
  assert.equal(reusable(idle(plain), routed), false);
});

it('refuses a stale or modified destination before enrollment', () => {
  const shifted = { ...routed, workerRouteSecret: 'oya-route-' + 'b'.repeat(32) };
  assert.equal(reusable(idle(routed), shifted), false);
  const pod = idle(routed);
  pod.spec.hostAliases = [{ hostnames: ['other.example'] }];
  assert.equal(reusable(pod, routed), false);
  for (const change of [{ name: 'other' }, { key: 'other' }, { optional: true }]) {
    const different = idle(routed);
    Object.assign(different.spec.containers[0].env[1].valueFrom.secretKeyRef, change);
    assert.equal(reusable(different, routed), false);
  }
});
