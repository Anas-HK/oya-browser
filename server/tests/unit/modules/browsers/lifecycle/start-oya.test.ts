/**
 * Unit tests for the warm half of an Oya Cloud start: a prestarted browser that
 * is already greeted is answered `ready` with a single-use CDP URL, and every
 * other case falls back to `starting`, which the caller polls as before.
 */
import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { warmStart } from '../../../../../src/modules/browsers/lifecycle/start-oya.ts';
import { WARM_CONNECT_MS } from '../../../../../src/modules/browsers/constants.ts';
import { registry } from '../../../../../src/modules/browsers/registry.ts';
import { FakeSocket, disconnectBrowser } from '../../../support/fakes.ts';
import { fakeRequest, stubControl } from '../../../support/browsers.ts';

const KEY = 'warm-key';
const B = 'b-warm';

/** Registers B as an enrolled cloud worker; `over` changes what it is. Returns its socket. */
function enrol(over: object = {}) {
  const ws = new FakeSocket();
  const spec = { ws, apiKey: KEY, name: 'Warm', cloudVerified: true, cdp: true, persona: { id: 'p-1' } };
  registry.add(B, { ...spec, ...over });
  return ws;
}

/** Registers and greets B. */
const greeted = (over: object = {}) => registry.online(B, enrol(over));

/** A start for B as `role`, on `wanted`. */
const startOf = (wanted = 'oya-cloud', role = 'operator') => ({
  req: fakeRequest({ key: KEY, headers: { host: 'oya.test' }, extra: { principal: { role } } }),
  res: null,
  key: KEY,
  wanted,
  persona: { id: 'p-1' },
});

/** The reply once the wait for a greeting has run out. */
async function afterWait(start = startOf()) {
  const reply = warmStart(start, B);
  mock.timers.tick(WARM_CONNECT_MS);
  return reply;
}

describe('warmStart', () => {
  beforeEach(() => {
    stubControl();
    mock.timers.enable({ apis: ['setTimeout'] });
  });
  afterEach(() => {
    disconnectBrowser(B);
    mock.restoreAll();
    mock.timers.reset();
  });

  it('answers ready with a fresh ticket for a greeted worker, in the shape a CDP start answers', async () => {
    greeted();
    assert.deepEqual(await warmStart(startOf(), B), {
      id: B,
      provider: 'oya-cloud',
      persona: 'p-1',
      status: 'ready',
      cdpUrl: `ws://oya.test/connect?ticket=ticket-1&browser=${B}`,
    });
  });

  it('waits for a greeting that lands inside the warm wait', async () => {
    const ws = enrol();
    const reply = warmStart(startOf(), B);
    registry.online(B, ws);
    assert.equal((await reply)?.status, 'ready');
  });

  it('falls back, issuing no ticket, when the greeting does not arrive in time', async () => {
    const { ticket } = stubControl();
    enrol();
    assert.equal(await afterWait(), null);
    assert.equal(ticket.mock.callCount(), 0);
  });

  it('falls back when the worker dropped before the wait began', async () => {
    assert.equal(await afterWait(), null);
  });

  for (const [why, over] of [
    ['did not prove its enrolment', { cloudVerified: false }],
    ['does not offer CDP', { cdp: false }],
    ['runs as another persona', { persona: { id: 'p-other' } }],
    ['registered under another key', { apiKey: 'someone-else' }],
  ] as const)
    it(`issues no ticket for a browser that ${why}`, async () => {
      const { ticket } = stubControl();
      greeted(over);
      assert.equal(await afterWait(), null);
      assert.equal(ticket.mock.callCount(), 0);
    });

  it('issues no ticket to a viewer, for a self-hosted start, or with no caller', async () => {
    const { ticket } = stubControl();
    greeted();
    assert.equal(await warmStart(startOf('oya-cloud', 'viewer'), B), null);
    assert.equal(await warmStart(startOf('oya-selfhosted'), B), null);
    const queued = startOf();
    delete queued.req.principal;
    assert.equal(await warmStart(queued, B), null, 'a queued start replayed by the worker has no caller');
    assert.equal(ticket.mock.callCount(), 0);
  });

  it('falls back rather than failing the start when the ticket cannot be stored', async () => {
    stubControl({
      ticket: async () => {
        throw new Error('store down');
      },
    });
    greeted();
    assert.equal(await warmStart(startOf(), B), null);
  });

  it('withholds the URL when the worker disconnects while the ticket is being stored', async () => {
    stubControl({ ticket: async () => (disconnectBrowser(B), 'ticket-1') });
    greeted();
    assert.equal(await warmStart(startOf(), B), null);
  });

  it('withholds the URL when another socket takes the browser over while the ticket is being stored', async () => {
    stubControl({ ticket: async () => (enrol(), 'ticket-1') });
    greeted();
    assert.equal(await warmStart(startOf(), B), null);
  });

  it('withholds the URL when the start is cancelled while the ticket is being stored', async () => {
    let cancelled = false;
    stubControl({
      ticket: async () => ((cancelled = true), 'ticket-1'),
      assertProvisioning: async () => {
        if (cancelled) throw new Error('Session creation was cancelled');
      },
    });
    greeted();
    assert.equal(await warmStart(startOf(), B), null);
  });
});
