/** Registered deployment reporting never waits for the hosted service. */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startCheckins } from '../../../../src/modules/reporting/index.ts';

afterEach(() => {
  delete process.env.OYA_REPORTING_KEY;
});

test('no requests leave unenrolled deployments', () => {
  delete process.env.OYA_REPORTING_KEY;
  const stop = startCheckins('1', () => assert.fail('no sampling'));
  stop();
});

test('offline recovery waits for the next interval and revocation cancels future sends', async (t) => {
  process.env.OYA_REPORTING_KEY = 'oya_report_' + 'x'.repeat(43);
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const sent: unknown[] = [];
  let browsers = 0;
  const stop = startCheckins(
    '1',
    () => browsers,
    async (_, init) => {
      sent.push(init?.body);
      if (sent.length === 1) throw Error('offline');
      return Response.json({ stopped: true });
    },
  );
  assert.equal(sent.length, 0);
  browsers = 3;
  t.mock.timers.tick(30000);
  assert.deepEqual(sent, [JSON.stringify({ version: '1', browsers: 3 })]);
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(86400000);
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(86400000);
  assert.equal(sent.length, 2);
  stop();
});

test('shutdown before startup sampling cancels every check-in', (t) => {
  process.env.OYA_REPORTING_KEY = 'oya_report_' + 'x'.repeat(43);
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const stop = startCheckins('1', () => assert.fail('stopped'));
  stop();
  t.mock.timers.tick(86400000);
});
