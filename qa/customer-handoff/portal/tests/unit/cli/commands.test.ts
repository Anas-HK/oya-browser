/** A prompt run must precede generation; only its resulting name can be replayed. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const scratch = await mkdtemp(join(tmpdir(), 'portal-sdk-'));
process.env.PORTAL_RESULTS_DIR = scratch;
const { learn, replay } = await import('../../../src/cli/commands.ts');
after(async () => {
  delete process.env.PORTAL_RESULTS_DIR;
  await rm(scratch, { recursive: true, force: true });
});
import { sdkFixture } from '../../support/sdk.ts';
test('SDK receives placeholders plus data and generates a playbook from the completed prompt', async () => {
  const { oya, calls, profiles } = sdkFixture();
  profiles.push({ id: 'p-0', name: 'MOCKED Availity' });
  process.env.AVAILITY_BROWSER_ID = 'own-browser';
  try {
    await learn(oya, 'availity');
    await replay(oya, 'availity');
  } finally {
    delete process.env.AVAILITY_BROWSER_ID;
  }
  const chat = calls.find((c) => c.path.endsWith('/chat'))!;
  const payload = JSON.stringify(chat.body.messages);
  assert.match(payload, /\{\{member_id\}\}/);
  assert.doesNotMatch(payload, /MOCKED|localhost|Mock!Pass|W284519733/);
  assert.equal((chat.body.data as Record<string, string>).member_id, 'W284519733');
  assert.equal(chat.body.secrets, undefined);
  const generated = calls.find((c) => c.path.endsWith('/playbooks'))!;
  assert.deepEqual(Object.keys(generated.body), ['name']);
  assert.ok(calls.indexOf(generated) > calls.indexOf(chat));
  assert.ok(calls.some((c) => c.path.includes(String(generated.body.name)) && c.path.endsWith('/play')));
});
test('a failed prompt never calls playbook generation', async () => {
  const { oya, calls, profiles } = sdkFixture('FAILED Cannot find member');
  profiles.push({ id: 'p-0', name: 'MOCKED Availity' });
  process.env.AVAILITY_BROWSER_ID = 'own-browser';
  try {
    await assert.rejects(() => learn(oya, 'availity'), /no playbook saved/);
  } finally {
    delete process.env.AVAILITY_BROWSER_ID;
  }
  assert.ok(!calls.some((c) => c.path.endsWith('/playbooks')));
});
test('login instructions delegate credential resolution to the profile', async () => {
  const source = await readFile(new URL('../../../src/cli/login.ts', import.meta.url), 'utf8');
  assert.match(source, /credentials stored for this site on the active profile/);
  assert.doesNotMatch(source, /PASSWORD|secrets:|ACCOUNTS|Mock!Pass/);
});
