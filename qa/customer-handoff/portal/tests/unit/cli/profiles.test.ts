/** Setup uses SDK profile APIs and never touches another browser's state. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, selectedBrowser } from '../../../src/cli/profiles.ts';
import { sdkFixture } from '../../support/sdk.ts';
test('setup is repeatable and provisions one domain per distinct profile', async () => {
  const { oya, calls, profiles } = sdkFixture();
  await setup(oya);
  await setup(oya);
  assert.equal(profiles.length, 3);
  assert.deepEqual(
    profiles.map((p) => p.name),
    ['MOCKED Availity', 'MOCKED Carelon', 'MOCKED RadMD'],
  );
  const writes = calls.filter((call) => call.path.endsWith('/credentials'));
  assert.equal(writes.length, 6);
  for (const profile of profiles)
    assert.equal(new Set(writes.filter((c) => c.path.includes(profile.id)).map((c) => c.body.domain)).size, 1);
  assert.ok(calls.every((c) => !c.path.includes('/browsers/')));
});
test('explicit browser selection rejects a mismatched profile', async () => {
  const { oya, profiles } = sdkFixture();
  profiles.push({ id: 'p-0', name: 'MOCKED Carelon' });
  process.env.AVAILITY_BROWSER_ID = 'own-browser';
  try {
    await assert.rejects(() => selectedBrowser(oya, 'availity'), /Select MOCKED Availity/);
  } finally {
    delete process.env.AVAILITY_BROWSER_ID;
  }
});
