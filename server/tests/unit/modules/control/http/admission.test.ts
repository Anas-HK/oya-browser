/**
 * Unit tests for the steps of HTTP admission: reserving with the request's
 * limits, answering a replay (with a fresh ticket in place of any token), and
 * persisting the start handler's answer before it is sent.
 */
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { ownDataDir } from '../../../support/data-dir.ts';

ownDataDir('oya-control-http-admission-');
const { registry } = await import('../../../../../src/modules/browsers/registry.ts');
const { FakeSocket } = await import('../../../support/fakes.ts');
const { control } = await import('../../../../../src/modules/control/service.ts');
const { answerReplay, persistOutcome, reserve, starting } =
  await import('../../../../../src/modules/control/http/admission.ts');

let n = 0;
/** A fresh session id. */
const nextId = () => `adm-${n++}`;

/** An Express-like request with an optional Idempotency-Key. */
const request = (body: any = {}, idempotency?: string) => ({
  body,
  get: (name) => (name === 'Idempotency-Key' ? idempotency : undefined),
});

/** A response that records its status and JSON. */
function response() {
  const res: any = { statusCode: 200 };
  res.status = (code) => ((res.statusCode = code), res);
  res.json = (body) => ((res.body = body), res);
  return res;
}

describe('reserve', () => {
  it('shares five slots across project credentials and admits a new start when one is released', async () => {
    const key = 'shared-project';
    const credential = await control().credential(key);
    const other = (await control().authenticate(credential.token)).key;
    const start = (project) => reserve(project, request(), 'cdp');
    const held = await Promise.all([key, other, key, other, key].map(start));
    assert.equal(held.filter((x) => x.state === 'provisioning').length, 5);
    await assert.rejects(start(other), { status: 429, code: 'quota_exceeded' });
    assert.equal((await start('independent-project')).state, 'provisioning');
    await control().complete(key, held[0].id, 400, {});
    assert.equal((await start(other)).state, 'provisioning');
  });

  it('reserves for the request, marking a server-run provider managed', async () => {
    const id = nextId();
    const x = await reserve('key-a', request({ id }), 'oya-selfhosted', { persona: { id: 'p1', maxConcurrent: 2 } });
    assert.equal(x.managed, true);
    assert.equal(x.persona, 'p1');
    assert.equal(x.provider, 'oya-selfhosted');
    assert.equal((await reserve('key-a', request(), 'cdp', {})).managed, false);
  });

  it('replays by Idempotency-Key', async () => {
    const first = await reserve('key-a', request({ a: 1 }, 'idem-1'), 'cdp', {});
    const again = await reserve('key-a', request({ a: 1 }, 'idem-1'), 'cdp', {});
    assert.equal(again.id, first.id);
    assert.equal(again.replay, true);
  });
});

describe('starting', () => {
  it('is the 202 body for a start that is not ready yet', () => {
    assert.deepEqual(starting('s', 'cdp', 'p', 'queued'), {
      id: 's',
      operationId: 's',
      provider: 'cdp',
      persona: 'p',
      status: 'starting',
      state: 'queued',
    });
  });
});

describe('answerReplay', () => {
  it('answers 202 while the original start has no outcome yet', async () => {
    const res = response();
    await answerReplay('key-a', {}, res, { id: 's', provider: 'cdp', persona: null, state: 'provisioning' });
    assert.equal(res.statusCode, 202);
    assert.equal(res.body.status, 'starting');
  });

  it('answers the stored outcome, swapping any token in the CDP URL for a fresh ticket', async () => {
    const res = response();
    const reservation = {
      id: 's',
      response: { status: 201, body: { cdpUrl: 'wss://h.example/cdp/s?token=secret', id: 's' } },
    };
    await answerReplay('key-a', { authToken: 'oya_cred' }, res, reservation);
    assert.equal(res.statusCode, 201);
    const url = new URL(res.body.cdpUrl);
    assert.equal(url.searchParams.get('token'), null);
    assert.equal(await control().redeem(url.searchParams.get('ticket'), 's'), 'oya_cred');
    assert.equal(reservation.response.body.cdpUrl, 'wss://h.example/cdp/s?token=secret', 'stored outcome untouched');
  });

  /** A replayed warm Oya Cloud start whose stored outcome was `ready`. */
  const warm = (state = 'ready') => ({
    id: 'warm-1',
    provider: 'oya-cloud',
    persona: 'p-1',
    state,
    response: { status: 201, body: { id: 'warm-1', status: 'ready', cdpUrl: 'wss://h.example/connect?ticket=spent' } },
  });

  /** Registers the warm worker as online under `apiKey`. */
  function greet(apiKey = 'key-a') {
    const ws = new FakeSocket();
    registry.add('warm-1', { ws, apiKey, name: 'Warm', cloudVerified: true, cdp: true, persona: { id: 'p-1' } });
    registry.online('warm-1', ws);
  }

  it('renews a warm start’s ticket while its browser is still online here under the caller’s key', async () => {
    greet();
    const res = response();
    await answerReplay('key-a', { authToken: 'oya_cred' }, res, warm());
    registry.remove('warm-1');
    const ticket = new URL(res.body.cdpUrl).searchParams.get('ticket');
    assert.equal(res.statusCode, 201);
    assert.notEqual(ticket, 'spent');
    assert.equal(await control().redeem(ticket, 'warm-1'), 'oya_cred');
  });

  for (const [why, arrange, state, role] of [
    ['its browser is gone', () => {}, 'ready', 'operator'],
    ['another key holds the browser id', () => greet('key-b'), 'ready', 'operator'],
    ['its session is no longer ready', greet, 'cleanup_pending', 'operator'],
    ['the caller is a viewer', greet, 'ready', 'viewer'],
  ] as const)
    it(`answers a warm replay 202 with no URL when ${why}`, async () => {
      arrange();
      const res = response();
      await answerReplay('key-a', { principal: { role } }, res, warm(state));
      registry.remove('warm-1');
      assert.deepEqual(
        [res.statusCode, res.body.status, res.body.state, res.body.cdpUrl],
        [202, 'starting', state, undefined],
      );
    });

  it('replays a borrowed browser on the current gateway and binds its ticket to the actual browser', async () => {
    const res = response();
    const req = { headers: { host: 'legacy.test' }, secure: true, authToken: 'scoped' };
    const body = { reused: true, id: 'borrowed', cdpUrl: 'wss://cdp.oyabrowser.com/connect?ticket=spent&browser=old' };
    await answerReplay('key-a', req, res, { id: 'operation', response: { status: 201, body } });
    const url = new URL(res.body.cdpUrl);
    assert.equal(url.origin, 'wss://legacy.test');
    assert.equal(url.searchParams.get('browser'), 'borrowed');
    const token = url.searchParams.get('ticket');
    await assert.rejects(control().redeem(token, 'operation'), { code: 'invalid_ticket' });
    assert.equal(await control().redeem(token, 'borrowed'), 'scoped');
    await assert.rejects(control().redeem(token, 'borrowed'), { code: 'invalid_ticket' });
  });

  it('answers a stored outcome without a CDP URL as it was', async () => {
    const res = response();
    await answerReplay('key-a', {}, res, { id: 's', response: { status: 400, body: { error: 'x' } } });
    assert.deepEqual([res.statusCode, res.body], [400, { error: 'x' }]);
  });
});

describe('persistOutcome', () => {
  it('stores the handler’s answer as the session’s outcome before sending it', async () => {
    const x = await control().reserve('key-a', { id: nextId(), provider: 'cdp' });
    const res = response();
    const sent = new Promise((resolve) => {
      const json = res.json;
      res.json = (body) => (json(body), resolve(body), res);
    });
    persistOutcome('key-a', x, res);
    res.statusCode = 200;
    res.json({ ok: true });
    assert.deepEqual(await sent, { ok: true });
    assert.equal((await control().store.get('session', x.id)).state, 'ready');
  });

  it('answers 503 storage_unavailable when the outcome cannot be stored', async () => {
    const res = response();
    const sent = new Promise((resolve) => {
      const json = res.json;
      res.json = (body) => (json(body), resolve(body), res);
    });
    const complete = mock.method(control(), 'complete', async () => {
      throw new Error('down');
    });
    persistOutcome('key-a', { id: 'op-1' }, res);
    res.json({ ok: true });
    assert.deepEqual(await sent, {
      error: 'Could not persist operation outcome',
      code: 'storage_unavailable',
      operationId: 'op-1',
    });
    assert.equal(res.statusCode, 503);
    complete.mock.restore();
  });
});
