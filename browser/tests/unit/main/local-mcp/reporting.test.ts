/** Local reporting against real disposable files with a synthetic keychain and no network. */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JsonFile } from '../../../../src/main/app/json-file.ts';
import { LocalReporting } from '../../../../src/main/local-mcp/reporting.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** A new desktop with isolated app data and deterministic dialog results. */
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'local-usage-'));
  dirs.push(dir);
  const file = new JsonFile<any>(() => path.join(dir, 'status.json'));
  const safeStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'keychain',
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString(),
  };
  const dialog = { showMessageBox: async () => ({ response: 0 }) };
  const values = { serverUrl: 'wss://oyabrowser.com/ws', apiKey: '' };
  const deps: any = {
    electron: { app: { getPath: () => dir }, dialog, safeStorage },
    config: { values },
    governance: {},
  };
  const requests: RequestInit[] = [];
  const send: typeof fetch = async (_, init) => {
    requests.push(init!);
    return Response.json({ stopped: false });
  };
  return {
    make: (transport = send) => new LocalReporting(deps, file, transport),
    requests,
    deps,
    values,
    dialog,
    file,
  };
}

test('a notice precedes the first anonymous send and daily acknowledgement survives restart', async () => {
  const f = fixture(),
    app = f.make();
  let notices = 0;
  f.dialog.showMessageBox = async () => {
    assert.equal(f.requests.length, 0);
    notices++;
    return { response: 0 };
  };
  await Promise.all([app.connected(), app.connected()]);
  await f.make().connected();
  assert.equal(notices, 1);
  assert.equal(f.requests.length, 1);
  assert.deepEqual(JSON.parse(String(f.requests[0].body)), { id: f.file.read().id });
  assert.equal(new Headers(f.requests[0].headers).has('Authorization'), false);
});

test('failure to show the disclosure or a workspace change during it prevents sending', async () => {
  const f = fixture(),
    app = f.make();
  f.dialog.showMessageBox = async () => {
    throw Error('no UI');
  };
  await app.connected();
  f.dialog.showMessageBox = async () => {
    app.bind();
    return { response: 0 };
  };
  await app.connected();
  assert.equal(f.requests.length, 0);
});

test('only a hosted workspace with a bound proof sends it and sign-out removes it', async () => {
  const f = fixture();
  f.values.apiKey = 'shared';
  f.make().bind('proof');
  await f.make().connected();
  assert.equal(new Headers(f.requests[0].headers).get('authorization'), 'Bearer proof');
  f.file.write({ ...f.file.read(), day: '' });
  f.make().bind();
  await f.make().connected();
  assert.equal(new Headers(f.requests[1].headers).has('authorization'), false);
});

test('a staff stop persists across dates and restarts', async () => {
  const f = fixture();
  await f.make(async () => Response.json({ stopped: true })).connected();
  f.file.write({ ...f.file.read(), day: '' });
  await f.make().connected();
  assert.equal(f.requests.length, 0);
});

test('managed deployments and closed reporters cannot transmit', async () => {
  const f = fixture(),
    app = f.make();
  f.deps.governance.configuration = {};
  await app.connected();
  delete f.deps.governance.configuration;
  app.stop();
  await app.connected();
  assert.equal(f.requests.length, 0);
});

test('offline retries wait for another connection after cooldown', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) });
  let attempts = 0;
  const app = fixture().make(async () => {
    attempts++;
    throw Error('offline');
  });
  await app.connected();
  await app.connected();
  assert.equal(attempts, 1);
  t.mock.timers.tick(60000);
  await app.connected();
  assert.equal(attempts, 2);
});

test('never replaces unreadable state that may contain a staff stop', async () => {
  const f = fixture();
  f.file.write({ id: 'bad', stopped: true });
  await f.make().connected();
  assert.equal(f.requests.length, 0);
  assert.equal(f.file.read()?.stopped, true);
});
test('a failed initial save never sends an installation ID that cannot be found again', async (t) => {
  const f = fixture();
  t.mock.method(f.file, 'write', () => {});
  await f.make().connected();
  assert.equal(f.requests.length, 0);
});
