/** Exercise address, credential and chat budgets in the same order as the HTTP server. */
import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';
import { Router } from 'express';
import { ownDataDir, restoreEnv } from '../support/data-dir.ts';

ownDataDir();
const { addressCap, capRequests } = await import('../../../src/app/request-cap.ts');
const { hopHeader } = await import('../../../src/modules/control/cluster/hop.ts');
const { router } = await import('../../../src/modules/playbooks/routes.ts');
const { LIMITS, heldBucketIds, reset } = await import('../../../src/platform/limits.ts');
const { allowKey, callRoute } = await import('../support/agent.ts');

const app = Router();
app.use(addressCap, capRequests, router);
const key = 'playbook-admission';
const definition = { method: 'GET', url: '/playbooks/missing' };
const respond = { method: 'POST', url: '/runs/missing/respond', body: { response: 'done' } };
const replay = ['play', 'play/v2', 'recover'].map((suffix) => ({
  method: 'POST',
  url: '/browsers/missing/playbooks/example/' + suffix,
}));

describe('playbook request limits', () => {
  const revoke = allowKey(key);
  after(revoke);
  beforeEach((t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
    t.mock.property(LIMITS, 'globalAddress', { burst: 1, perMinute: 60 });
    t.mock.property(LIMITS, 'global', { burst: 2, perMinute: 60 });
    t.mock.property(LIMITS, 'chat', { burst: 1, perMinute: 60 });
    reset();
  });

  for (const route of [definition, respond, ...replay]) {
    it('limits ' + route.url + ' before authentication even on a standalone router', async () => {
      assert.equal((await callRoute(router, route)).status, 401);
      const reply = await callRoute(router, { ...route, key });
      assert.equal(reply.status, 429);
      assert.deepEqual(reply.body, {
        error: 'Rate limit exceeded for requests from this address',
        limit: 60,
        retryAfter: 1,
      });
      assert.equal(reply.headers['RateLimit-Limit'], '60');
      assert.equal(reply.headers['RateLimit-Remaining'], '0');
      assert.equal(reply.headers['Retry-After'], '1');
    });
  }

  it('charges the address and caller once and admits a retry after refill', async (t) => {
    const first = await callRoute(app, { ...respond, key });
    assert.equal(first.status, 409);
    assert.equal(first.headers['RateLimit-Remaining'], '1');
    assert.equal((await callRoute(app, { ...definition, key })).status, 429);
    t.mock.timers.tick(1000);
    assert.equal((await callRoute(app, { ...definition, key })).status, 404);
  });

  it('keeps different source addresses independent', async () => {
    await callRoute(app, definition);
    const extra = { socket: { remoteAddress: '192.0.2.2' } };
    assert.equal((await callRoute(app, { ...respond, key, extra })).status, 409);
  });

  it('keeps caller budgets separate behind a shared address', async (t) => {
    t.mock.property(LIMITS.globalAddress, 'burst', 4);
    const other = 'another-playbook-key';
    t.after(allowKey(other));
    for (let i = 0; i < 2; i++) assert.equal((await callRoute(app, { ...respond, key })).status, 409);
    const refused = await callRoute(app, { ...respond, key });
    assert.equal(refused.status, 429);
    assert.equal(refused.body.error, 'Rate limit exceeded for requests');
    assert.equal((await callRoute(app, { ...respond, key: other })).status, 409);
  });

  it('charges only replay and recovery to the shared chat budget', async (t) => {
    t.mock.property(LIMITS.globalAddress, 'perMinute', 0);
    t.mock.property(LIMITS.global, 'perMinute', 0);
    assert.equal((await callRoute(app, { ...replay[0], key })).status, 404);
    for (const route of replay)
      assert.equal((await callRoute(app, { ...route, key })).body.error, 'Rate limit exceeded for chat');
    assert.equal((await callRoute(app, { ...definition, key })).status, 404);
    assert.equal((await callRoute(app, { ...respond, key })).status, 409);
  });

  for (const budget of ['globalAddress', 'global'] as const) {
    it('reserves probe exemptions for actual GET and HEAD reads under an exhausted ' + budget + ' limit', async (t) => {
      t.mock.property(LIMITS[budget === 'global' ? 'globalAddress' : 'global'], 'perMinute', 0);
      t.mock.property(LIMITS[budget], 'burst', 1);
      const routes = Router();
      routes.use(['/api', '/mcp'], addressCap, capRequests, (_req, res) => res.json({ ok: true }));
      const request = async (method: string, mount: string, path: string) =>
        (await callRoute(routes, { method, url: mount + path, extra: { path } })).status;
      assert.equal(await request('POST', '/mcp', '/pool'), 200);
      for (const path of ['/health', '/metrics']) {
        for (const method of ['GET', 'HEAD', 'POST']) {
          assert.equal(await request(method, '/mcp', path), 429);
          assert.equal(await request(method, '/api', path), method === 'POST' ? 429 : 200);
        }
      }
    });
  }

  it('skips both ingress budgets only for a verified hop', async (t) => {
    const saved = process.env.OYA_CLUSTER_SECRET;
    t.after(() => restoreEnv('OYA_CLUSTER_SECRET', saved));
    process.env.OYA_CLUSTER_SECRET = 'test-cluster';
    const headers = { 'x-oya-hop': hopHeader(definition.method, definition.url) };
    assert.equal((await callRoute(app, { ...definition, key, headers })).status, 404);
    assert.deepEqual(heldBucketIds(), []);
    headers['x-oya-hop'] = 'invalid';
    assert.equal((await callRoute(app, { ...definition, key, headers })).status, 404);
    assert.equal((await callRoute(app, { ...definition, key, headers })).status, 429);
  });
});
