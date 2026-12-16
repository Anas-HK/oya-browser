/** Managed public lookups must claim the exact cookie-free identity in their durable enrollment. */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { ownDataDir } from '../../../support/data-dir.ts';
ownDataDir();
const { control, hash } = await import('../../../../../src/modules/control/service.ts');
const { adopt, checkEnrolment } = await import('../../../../../src/modules/browsers/connection/registration.ts');
const { publicPersonaId } = await import('../../../../../src/modules/personas/index.ts');
it('rejects missing and substituted identities before a public browser can use the project default', async () => {
  const id = 'public-test-session';
  const persona = publicPersonaId(id);
  await control().store.transact((tx) =>
    tx.put('session', id, { id, state: 'starting', persona, enrollmentHash: hash('test-enroll') }),
  );
  await assert.rejects(checkEnrolment(id, 'test-enroll'), /mismatch/);
  await assert.rejects(checkEnrolment(id, 'test-enroll', publicPersonaId('other')), /mismatch/);
  await assert.rejects(checkEnrolment(id, 'wrong', persona), /token required/);
  assert.equal(await checkEnrolment(id, 'test-enroll', persona), true);
});

it('allows five registered browsers and refuses the sixth across profiles', async () => {
  const apiKey = 'registration-limit';
  const connect = (browserId) =>
    adopt(
      { apiKey, authToken: apiKey, browserId, ws: null, persona: { id: browserId, maxConcurrent: 1 } },
      'oya-desktop',
    );
  for (let i = 0; i < 5; i++) await connect('desktop-' + i);
  await assert.rejects(connect('desktop-overflow'), { status: 429, code: 'quota_exceeded' });
});
