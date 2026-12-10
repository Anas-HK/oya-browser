/** Rate limits follow only addresses supplied by the configured fixture ingress. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trainingPeer } from '../../../src/app/training.ts';
import type { Request } from '../../../src/types/index.ts';

test('clients behind a trusted ingress have independent quotas and direct callers use the socket address', () => {
  for (const ip of ['192.0.2.1', '192.0.2.2']) {
    const req = { headers: { 'x-real-ip': ip }, socket: { remoteAddress: '127.0.0.1' } } as unknown as Request;
    assert.equal(trainingPeer(req, true), ip);
    assert.equal(trainingPeer(req, false), '127.0.0.1');
  }
});
