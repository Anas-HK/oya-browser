/** Route guard coverage through the mounted Express router with fake account sessions. */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { sessionUsers } from '../../../../src/modules/auth/middleware.ts';
import { reportingRoutes, Reporting, reportingRows } from '../../../../src/modules/reporting/index.ts';
import { ACTIVITY_BATCHES_PER_MINUTE } from '../../../../src/platform/constants.ts';
import { recent } from '../../../../src/platform/audit.ts';
import { fakeRequest, routeThrough } from '../../support/auth.ts';

const router = reportingRoutes(
  new Reporting(reportingRows, Date.now, {
    localActivity: () => {},
    localMcpConnected: () => {},
    registeredServerCheckedIn: () => {},
  }),
);
const path = '/admin/reporting/suppress';
const body = { id: randomUUID(), reason: 'Customer request' };
const call = (token: string) =>
  routeThrough(router, fakeRequest({ method: 'POST', path, body, headers: { authorization: 'Bearer ' + token } }));

afterEach(() => {
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.OYA_ADMIN_EMAILS;
});

test('a verified staff session is required and suppression is audited', async (t) => {
  process.env.STRIPE_SECRET_KEY = 'test';
  process.env.OYA_ADMIN_EMAILS = 'staff@example.org';
  t.mock.method(sessionUsers, 'configured', () => true);
  t.mock.method(sessionUsers, 'getUser', async (id: string) => ({
    data: { user: { id, email: id + '@example.org', email_confirmed_at: 'confirmed' } },
  }));
  assert.equal((await call('person')).statusCode, 403);
  assert.equal((await call('staff')).statusCode, 200);
  const [entry] = recent({ action: 'admin.reporting.suppress' });
  assert.deepEqual([entry.actor_user, entry.target_id], ['staff', body.id]);
});

test('only the hosted service accepts connection reports', async () => {
  const req = fakeRequest({ method: 'POST', path: '/telemetry/local-mcp', body: { id: randomUUID() } });
  await assert.rejects(routeThrough(router, req), { status: 404 });
});

test('an office can report multiple installations from one address within a bounded burst', async () => {
  process.env.STRIPE_SECRET_KEY = 'test';
  const submit = () =>
    routeThrough(router, fakeRequest({ method: 'POST', path: '/telemetry/local-mcp', body: { id: randomUUID() } }));
  for (let n = 0; n < 60; n++) assert.equal((await submit()).statusCode, 200);
  await assert.rejects(submit(), { status: 429 });
});

test('activity route variants share the same separate intake quota', async (t) => {
  process.env.STRIPE_SECRET_KEY = 'test';
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const path = '/telemetry/local-mcp-activity';
  const events = [{ kind: 'initialize', duration_ms: 0, outcome: 'ok' }];
  const body = { id: randomUUID(), version: '1.0.374', platform: 'linux', events };
  const submit = (path: string) => routeThrough(router, fakeRequest({ method: 'POST', path, body }));
  for (let n = 0; n < ACTIVITY_BATCHES_PER_MINUTE; n++) assert.equal((await submit(path)).statusCode, 200);
  await assert.rejects(submit(path + '/'), { status: 429 });
});
