/**
 * Unit tests for the CDP URL handed to callers: always this server's gateway,
 * with a single-use ticket, over wss when the request came in over TLS.
 */
import { describe, it, after, afterEach, mock } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { browserCdpUrl } from '../../../../../src/modules/browsers/lifecycle/cdp-url.ts';
import { DEFAULT_PORT } from '../../../../../src/modules/browsers/constants.ts';
import { fakeRequest, stubControl } from '../../../support/browsers.ts';

describe('browserCdpUrl', () => {
  afterEach(() => mock.restoreAll());

  it('points at this host’s /connect with a fresh ticket for the browser', async () => {
    const { ticket } = stubControl({ ticket: async () => 't/1' });
    const url = await browserCdpUrl(fakeRequest({ headers: { host: 'oya.test' } }), 'b 1');
    assert.equal(url, 'ws://oya.test/connect?ticket=t%2F1&browser=b%201');
    assert.deepEqual(ticket.mock.calls[0].arguments, ['key-a', 'b 1', 'key-a']);
  });

  it('uses wss behind a TLS-terminating proxy', async () => {
    stubControl();
    const req = fakeRequest({ headers: { host: 'oya.test', 'x-forwarded-proto': 'https' } });
    assert.match(await browserCdpUrl(req, 'b'), /^wss:\/\/oya\.test\//);
  });

  it('ties the ticket to the credential the caller used', async () => {
    const { ticket } = stubControl();
    await browserCdpUrl(fakeRequest({ headers: { host: 'h' }, extra: { authToken: 'oya_scoped' } }), 'b');
    assert.equal(ticket.mock.calls[0].arguments[2], 'oya_scoped');
  });

  it('names localhost and the default port when there is no Host header', async () => {
    stubControl();
    const saved = process.env.PORT;
    delete process.env.PORT;
    try {
      assert.match(await browserCdpUrl(fakeRequest(), 'b'), new RegExp(`^ws://localhost:${DEFAULT_PORT}/`));
    } finally {
      if (saved !== undefined) process.env.PORT = saved;
    }
  });
});

describe('projected CDP route', () => {
  const folder = mkdtempSync(join(tmpdir(), 'oya-cdp-route-'));
  const file = join(folder, 'route');
  const request = () => fakeRequest({ headers: { host: 'legacy.test', 'x-forwarded-proto': 'https' } });

  afterEach(() => {
    mock.restoreAll();
    delete process.env.OYA_CDP_ROUTE_FILE;
    rmSync(file, { force: true });
  });

  it('changes only new ticket destinations and reverts in the same process on rollback', async () => {
    const { ticket } = stubControl({ ticket: async () => 'fresh' });
    process.env.OYA_CDP_ROUTE_FILE = file;
    writeFileSync(file, 'direct');
    assert.equal(await browserCdpUrl(request(), 'b-1'), 'wss://cdp.oyabrowser.com/connect?ticket=fresh&browser=b-1');
    writeFileSync(file, 'legacy');
    assert.equal(await browserCdpUrl(request(), 'b-1'), 'wss://legacy.test/connect?ticket=fresh&browser=b-1');
    assert.equal(ticket.mock.callCount(), 2);
  });

  it('keeps the request origin on a missing projection or an untrusted destination', async () => {
    stubControl();
    process.env.OYA_CDP_ROUTE_FILE = file;
    assert.equal(new URL(await browserCdpUrl(request(), 'b')).host, 'legacy.test');
    writeFileSync(file, 'wss://foreign.example/connect');
    assert.equal(new URL(await browserCdpUrl(request(), 'b')).host, 'legacy.test');
  });

  it('keeps noncanonical browser identifiers on the original gateway', async () => {
    stubControl();
    process.env.OYA_CDP_ROUTE_FILE = file;
    writeFileSync(file, 'direct');
    const url = new URL(await browserCdpUrl(request(), 'a b'));
    assert.equal(url.host, 'legacy.test');
    assert.equal(url.searchParams.get('browser'), 'a b');
  });

  after(() => rmSync(folder, { recursive: true }));
});
