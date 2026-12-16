/** Real private socket with a synthetic environment. No Electron session or network is involved. */
import { it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { once } from 'node:events';
import { join } from 'node:path';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { awaitAssignment } from '../../../../src/main/warm/index.ts';

const uid = 'standby-1';
const assignment = {
  OYA_API_KEY: 'scratch',
  OYA_SERVER_URL: 'ws://server:3100/ws',
  OYA_BROWSER_ID: 'b',
  OYA_BROWSER_NAME: 'probe',
  OYA_ENROLLMENT_TOKEN: 'once',
  OYA_AUTO_CONNECT: 'true',
  OYA_PROVIDER: 'oya-cloud',
  OYA_PERSONA: 'private',
  OYA_MAX_LIFETIME_MINUTES: '70',
};
let root, dir, env;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ow-'));
  dir = join(root, 'd');
  env = { OYA_DOCKER: 'true', OYA_WARM_UID: uid };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** Simulate the operator's stdin relay. */
function send(data) {
  const socket = connect(join(dir, 'claim.sock'));
  socket.end(JSON.stringify(data));
  return socket;
}
it('accepts one private handoff before the profile is read and starts the full lifetime', async () => {
  const claimed = awaitAssignment(env, dir);
  assert.equal(env.OYA_API_KEY, undefined);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  const socket = send({ uid, env: assignment });
  const [ack] = await once(socket, 'data');
  assert.equal(ack.toString(), 'accepted');
  assert.equal(await claimed, 70 * 60000);
  assert.deepEqual(env, { OYA_DOCKER: 'true', OYA_WARM_UID: uid, ...assignment });
  const again = send({ uid, env: assignment });
  assert.ok(await once(again, 'error'));
});
for (const [reason, frame] of Object.entries({
  'different pod': { uid: 'replacement', env: assignment },
  'process options': { uid, env: { ...assignment, NODE_OPTIONS: 'unexpected' } },
  'missing enrollment': { uid, env: { ...assignment, OYA_ENROLLMENT_TOKEN: '' } },
  'invalid lifetime': { uid, env: { ...assignment, OYA_MAX_LIFETIME_MINUTES: '-1' } },
  'incomplete frame': {},
  'unbounded payload': { uid, env: { ...assignment, OYA_BROWSER_NAME: 'a'.repeat(66000) } },
}))
  it('fails closed on ' + reason, async () => {
    const claimed = awaitAssignment(env, dir);
    send(frame)
      .on('error', () => {})
      .resume();
    await assert.rejects(claimed, /Worker assignment failed/);
    assert.deepEqual(env, { OYA_DOCKER: 'true', OYA_WARM_UID: uid });
  });
it('refuses an existing customer environment before opening a socket', async () => {
  await assert.rejects(awaitAssignment({ ...env, OYA_API_KEY: 'busy' }, dir));
});
