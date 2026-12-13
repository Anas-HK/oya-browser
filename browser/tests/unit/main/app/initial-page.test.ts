/** A cold target must stay inert and private until native startup completes. */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { InitialPage } from '../../../../src/main/app/initial-page.ts';
import { PRIVATE_STARTUP_MS } from '../../../../src/main/app/constants.ts';
const method = 'Emulation.setTimezoneOverride';
it('uses only the first setting from its exact reserved target and waits for native installation', async () => {
  const page = new InitialPage('private');
  const id = page.target.targetId;
  const zone = page.negotiate(() => assert.deepEqual(page.include([]), [page.target]));
  assert.equal(page.accept('foreign', method, { timezoneId: 'Asia/Tokyo' }), undefined);
  let ran = false;
  const work = page.accept(id, method, { timezoneId: 'Europe/London' })!.then(() => {
    ran = true;
  });
  page.accept(id, method, { timezoneId: 'Europe/Paris' });
  assert.equal(await zone, 'Europe/London');
  assert.equal(ran, false);
  page.finish();
  await work;
  assert.equal(ran, true);
  assert.deepEqual(page.include([page.target]), [page.target]);
});
for (const params of [{ timezoneId: 'Invalid/Zone' }, { timezoneId: '+04:00' }, { timezoneId: 'UTC', extra: true }]) {
  it('does not apply invalid settings ' + JSON.stringify(params), async () => {
    const page = new InitialPage('private');
    const zone = page.negotiate(() => page.accept(page.target.targetId, method, params));
    assert.equal(await zone, undefined);
    page.finish();
  });
}
it('bounds a client that does not send a startup setting', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = new InitialPage('private');
  const zone = page.negotiate(() => {});
  t.mock.timers.tick(PRIVATE_STARTUP_MS);
  assert.equal(await zone, undefined);
  page.finish();
});
