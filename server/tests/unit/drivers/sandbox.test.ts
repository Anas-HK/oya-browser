/**
 * Unit tests for Oya Cloud sandboxes with the runtime SDK client's calls
 * stubbed: creating a browser's sandbox, deleting only one this key owns, and
 * listing a key's sandboxes alongside its connected browsers.
 */
import { describe, it, before, beforeEach, afterEach, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { Status } from '../../../src/platform/http-status.ts';
import { ownDataDir, restoreEnv } from '../support/data-dir.ts';

ownDataDir('oya-sandbox-');
/** The settings a configured deployment has. */
const CLOUD = {
  OYA_WORKER_WS_URL: '',
  OYA_CLOUD_API_KEY: 'cloud-key',
  OYA_CLOUD_SNAPSHOT: 'oya-browser:1',
  OYA_PUBLIC_WS_URL: 'wss://oya.example/ws',
};
const saved = Object.fromEntries(Object.keys(CLOUD).map((name) => [name, process.env[name]]));
Object.assign(process.env, CLOUD);
after(() => Object.entries(saved).forEach(([name, value]) => restoreEnv(name, value)));

const sandbox = await import('../../../src/drivers/sandbox.ts');
const { client } = await import('../../../src/drivers/sandbox/client.ts');
const { ownerTag, PREFIX } = await import('../../../src/drivers/sandbox/config.ts');
const { control, hash } = await import('../../../src/modules/control/service.ts');
const { WORKERS } = await import('../../../src/drivers/sandbox/worker.ts');

/** A sandbox as the SDK returns one, with the entrypoint already running unless told otherwise. */
function fakeSandbox({ labels = {}, image = 'ok', running = true }: any = {}) {
  return {
    id: 'sb-1',
    labels,
    setTtl: mock.fn(async () => {}),
    delete: mock.fn(async () => {}),
    process: {
      executeCommand: mock.fn(async () => ({ result: image })),
      getEntrypointSession: async () => ({
        commands: running ? [{ command: 'cd /app && /docker-entrypoint.sh', exitCode: null }] : [],
      }),
      createSession: mock.fn(async () => {}),
      executeSessionCommand: mock.fn(async () => {}),
    },
  };
}

let daytona: any;
before(async () => {
  daytona = await client();
});
afterEach(() => mock.restoreAll());

describe('createSandbox', () => {
  it('reserves a browser and creates its labelled sandbox with the enrolment contract', async () => {
    const box = fakeSandbox();
    const create = mock.method(daytona, 'create', async () => box);
    const made = await sandbox.createSandbox({ apiKey: 'user-key', name: 'Research', persona: 'p-1' });
    const [spec, options] = create.mock.calls[0].arguments as any[];
    assert.equal(made.sandboxName, PREFIX + made.browserId);
    assert.equal(spec.name, made.sandboxName);
    assert.deepEqual(spec.labels, {
      'oya-browser': 'true',
      'oya-browser-id': made.browserId,
      'oya-owner': ownerTag('user-key'),
      'oya-name': 'Research',
      'oya-persona': 'p-1',
    });
    assert.equal(spec.envVars.OYA_API_KEY, 'user-key');
    const reservation = await control().store.get('session', made.browserId);
    assert.equal(reservation.enrollmentHash, hash(spec.envVars.OYA_ENROLLMENT_TOKEN));
    assert.equal(spec.envVars.OYA_SERVER_URL, 'wss://oya.example/ws');
    assert.equal(spec.envVars.OYA_WORKER_WS_URL, undefined);
    assert.equal(spec.envVars.OYA_PERSONA, 'p-1');
    assert.equal(spec.envVars.OYA_REMOTE_DEBUGGING_HOST, undefined, 'native relay needs no local listener');
    assert.equal(spec.envVars.OYA_REMOTE_DEBUGGING_PORT, undefined, 'native relay needs no debugging port');
    assert.ok(!JSON.stringify(spec.labels).includes('user-key'), 'labels carry a digest of the key, never the key');
    assert.ok(options.timeout > 0);
    assert.equal(box.setTtl.mock.callCount(), 1);
    assert.equal(sandbox.isProvisioned(made.browserId), true);
    const session = await control().findSession('user-key', made.browserId);
    assert.equal(session.provider, 'oya-cloud');
  });

  it('starts the browser in a legacy image whose entrypoint is not running', async () => {
    const box = fakeSandbox({ running: false });
    mock.method(daytona, 'create', async () => box);
    await sandbox.createSandbox({ apiKey: 'legacy-key' });
    assert.equal(box.process.createSession.mock.callCount(), 1);
    assert.match((box.process.executeSessionCommand.mock.calls[0].arguments as any[])[1].command, /docker-entrypoint/);
  });

  it('deletes a sandbox whose snapshot is not an Oya browser image, and says so', async () => {
    const box = fakeSandbox({ image: '' });
    mock.method(daytona, 'create', async () => box);
    await assert.rejects(sandbox.createSandbox({ apiKey: 'wrong-image-key' }), {
      status: Status.CONFLICT,
      message: /OYA_CLOUD_SNAPSHOT "oya-browser:1" has no \/docker-entrypoint\.sh/,
    });
    assert.equal(box.delete.mock.callCount(), 1);
  });

  it('checks the browser while the hard TTL is still being set, so the TTL adds no round trip', async () => {
    let setTtl;
    const box: any = fakeSandbox();
    box.setTtl = mock.fn(() => new Promise((resolve) => (setTtl = resolve)));
    mock.method(daytona, 'create', async () => box);
    const made = sandbox.createSandbox({ apiKey: 'parallel-create-key' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(box.process.executeCommand.mock.callCount(), 1, 'browser probe ran before the TTL answered');
    setTtl();
    await made;
  });

  it('deletes a sandbox whose hard TTL could not be set, since it could otherwise bill forever', async () => {
    const box: any = fakeSandbox();
    box.setTtl = mock.fn(async () => {
      throw new Error('ttl refused');
    });
    mock.method(daytona, 'create', async () => box);
    await assert.rejects(sandbox.createSandbox({ apiKey: 'ttl-failure-key' }), /ttl refused/);
    assert.equal(box.delete.mock.callCount(), 1);
  });

  it('reports a wrong snapshot, not the TTL failure on the sandbox it deleted', async () => {
    const box: any = fakeSandbox({ image: '' });
    box.setTtl = mock.fn(async () => {
      throw new Error('sandbox gone');
    });
    mock.method(daytona, 'create', async () => box);
    await assert.rejects(sandbox.createSandbox({ apiKey: 'snapshot-failure-key' }), { status: Status.CONFLICT });
  });

  it('deletes a sandbox with no hard TTL even when its browser also failed to start', async () => {
    const box: any = fakeSandbox({ running: false });
    box.setTtl = mock.fn(async () => {
      throw new Error('ttl refused');
    });
    box.process.createSession = mock.fn(async () => {
      throw new Error('no session');
    });
    mock.method(daytona, 'create', async () => box);
    await assert.rejects(sandbox.createSandbox({ apiKey: 'session-failure-key' }), /no session/);
    assert.equal(box.delete.mock.callCount(), 1);
  });

  it('requires an API key', async () => {
    await assert.rejects(sandbox.createSandbox({}), { status: Status.BAD_REQUEST, message: 'An API key is required' });
  });
});

describe('Daytona control socket', () => {
  const callback = 'wss://worker.example/ws';
  beforeEach(() => {
    process.env.OYA_WORKER_WS_URL = callback;
  });
  afterEach(() => {
    process.env.OYA_WORKER_WS_URL = '';
  });

  it('passes both endpoints to the snapshot without changing the public origin', async () => {
    const create = mock.method(daytona, 'create', async () => fakeSandbox());
    await sandbox.createSandbox({ apiKey: 'worker-key' });
    const [spec] = create.mock.calls[0].arguments as any[];
    assert.equal(spec.envVars.OYA_WORKER_WS_URL, callback);
    assert.equal(spec.envVars.OYA_SERVER_URL, CLOUD.OYA_PUBLIC_WS_URL);
  });

  it('uses the operator callback even when the tenant supplies its own Daytona account', async () => {
    const keyConfig = await import('../../../src/modules/config/service.ts');
    const apiKey = 'customer-key';
    await keyConfig.set(apiKey, { daytona_api_key: 'customer', daytona_snapshot: 'custom' });
    const create = mock.fn(async () => ({ id: 'customer-box' }));
    const original = WORKERS.daytona;
    WORKERS.daytona = { ...original, create };
    try {
      await sandbox.createSandbox({ apiKey, workerWsUrl: 'wss://other.example/ws' });
    } finally {
      WORKERS.daytona = original;
    }
    const [config, spec] = create.mock.calls[0].arguments as any[];
    assert.equal(config.apiKey, 'customer');
    assert.equal(spec.env.OYA_WORKER_WS_URL, callback);
    assert.equal(spec.env.OYA_SERVER_URL, CLOUD.OYA_PUBLIC_WS_URL);
  });

  it('rejects invalid launch settings before reservation but still removes owned workers', async () => {
    process.env.OYA_WORKER_WS_URL = 'ws://worker.example/ws';
    const reserve = mock.method(control(), 'reserve');
    const create = mock.method(daytona, 'create', async () => fakeSandbox());
    await assert.rejects(sandbox.createSandbox({ apiKey: 'user-key' }), { status: Status.CONFLICT });
    assert.equal(reserve.mock.callCount(), 0);
    assert.equal(create.mock.callCount(), 0);
    const box = fakeSandbox({ labels: { 'oya-browser-id': 'old', 'oya-owner': ownerTag('user-key') } });
    mock.method(daytona, 'get', async () => box);
    assert.equal(await sandbox.removeSandbox('old', 'user-key', 'daytona'), true);
  });
});

describe('removeSandbox', () => {
  it('deletes the sandbox of a browser this key owns', async () => {
    const box = fakeSandbox({ labels: { 'oya-browser-id': 'b-1', 'oya-owner': ownerTag('user-key') } });
    const get = mock.method(daytona, 'get', async () => box);
    assert.equal(await sandbox.removeSandbox('b-1', 'user-key'), true);
    assert.equal((get.mock.calls[0].arguments as any[])[0], `${PREFIX}b-1`);
    assert.equal(box.delete.mock.callCount(), 1);
    assert.equal(sandbox.isProvisioned('b-1'), false);
  });

  it('answers another key as if there were no sandbox, deleting nothing', async () => {
    const box = fakeSandbox({ labels: { 'oya-browser-id': 'b-1', 'oya-owner': ownerTag('user-key') } });
    mock.method(daytona, 'get', async () => box);
    assert.equal(await sandbox.removeSandbox('b-1', 'someone-else'), false);
    assert.equal(box.delete.mock.callCount(), 0);
  });

  it('answers false for a sandbox that does not exist', async () => {
    mock.method(daytona, 'get', async () => Promise.reject(Object.assign(new Error('nope'), { statusCode: 404 })));
    assert.equal(await sandbox.removeSandbox('b-404', 'user-key'), false);
  });

  it('passes on a runtime failure other than not found', async () => {
    mock.method(daytona, 'get', async () => Promise.reject(Object.assign(new Error('upstream down'), { status: 503 })));
    await assert.rejects(sandbox.removeSandbox('b-1', 'user-key'), /upstream down/);
  });

  it('refuses a sandbox whose labels do not name this browser', async () => {
    mock.method(daytona, 'get', async () => fakeSandbox({ labels: { 'oya-browser-id': 'b-other' } }));
    await assert.rejects(sandbox.removeSandbox('b-1', 'user-key'), { message: 'Sandbox ownership mismatch' });
  });

  it('requires an API key', async () => {
    await assert.rejects(sandbox.removeSandbox('b-1', ''), { status: Status.BAD_REQUEST });
  });
});

describe('listSandboxBrowsers', () => {
  /** The SDK's listing: an async iterable of these sandboxes. */
  const listing = (...boxes: any[]) =>
    mock.method(daytona, 'list', async function* () {
      yield* boxes;
    });
  /** Labels of a live browser sandbox owned by `key`. */
  const owned = (key: string, id: string, extra = {}) => ({
    'oya-browser': 'true',
    'oya-owner': ownerTag(key),
    'oya-browser-id': id,
    ...extra,
  });

  beforeEach(() => mock.timers.enable({ apis: ['Date'], now: Date.now() + 60_000 }));
  afterEach(() => mock.timers.reset());

  it('lists the key’s disconnected sandboxes as dead rows and overlays connected browsers', async () => {
    listing(
      { state: 'started', labels: owned('list-key', 'b-1', { 'oya-name': 'One', 'oya-persona': 'p-9' }) },
      { state: 'stopped', labels: owned('list-key', 'b-2') },
      { state: 'started', labels: owned('other-key', 'b-3') },
      { state: 'deleted', labels: owned('list-key', 'b-4') },
      { state: 'started', labels: { ...owned('list-key', 'b-5'), 'oya-browser': 'false' } },
    );
    const rows = await sandbox.listSandboxBrowsers('list-key', [
      { id: 'b-2', health: 'ok' },
      { id: 'b-x', health: 'ok' },
    ]);
    const byId = Object.fromEntries(rows.map((r: any) => [r.id, r]));
    assert.deepEqual(Object.keys(byId).sort(), ['b-1', 'b-2', 'b-x'], 'never trusts the upstream filter');
    assert.deepEqual(
      [byId['b-1'].name, byId['b-1'].persona, byId['b-1'].health, byId['b-1'].sandboxState],
      ['One', 'p-9', 'dead', 'started'],
    );
    assert.deepEqual(byId['b-2'], { id: 'b-2', health: 'ok', provider: 'oya-cloud' });
    assert.deepEqual(byId['b-x'], { id: 'b-x', health: 'ok' });
  });

  it('reuses a fresh inventory instead of asking again', async () => {
    const list = listing({ state: 'started', labels: owned('cache-key', 'b-1') });
    await sandbox.listSandboxBrowsers('cache-key');
    await sandbox.listSandboxBrowsers('cache-key');
    assert.equal(list.mock.callCount(), 1);
  });

  it('answers with what it has when a refresh fails', async () => {
    mock.method(console, 'warn', () => {});
    mock.method(daytona, 'list', () => {
      throw new Error('runtime down');
    });
    assert.deepEqual(await sandbox.listSandboxBrowsers('failing-key', [{ id: 'c' }]), [{ id: 'c' }]);
  });

  it('passes connected browsers through without a key', async () => {
    assert.deepEqual(await sandbox.listSandboxBrowsers('', [{ id: 'c' }]), [{ id: 'c' }]);
  });
});

describe('runtime selection', () => {
  /** A worker that records what it is asked, holding one sandbox owned by `user-key`. */
  const fakeWorker = () => ({
    id: 'fake',
    ownAccount: () => false,
    settings: () => ({}),
    missing: () => [],
    create: mock.fn(async () => ({ id: 'fake-1' })),
    find: mock.fn(async (_config, name) => ({
      labels: { 'oya-browser-id': name.slice(PREFIX.length), 'oya-owner': ownerTag('user-key') },
      state: 'running',
      destroy: async () => {},
    })),
    list: async () => [],
  });
  let fake;
  beforeEach(() => {
    fake = fakeWorker();
    WORKERS.fake = fake;
  });
  after(() => delete WORKERS.fake);

  it('records the runtime a sandbox was made on, for cleanup to follow later', async () => {
    process.env.OYA_CLOUD_RUNTIME = 'fake';
    try {
      const update = mock.method(control(), 'update');
      const made = await sandbox.createSandbox({ apiKey: 'user-key' });
      assert.equal(made.runtime, 'fake');
      const cleanup = update.mock.calls.map((call: any) => call.arguments[2].cleanup).find(Boolean);
      assert.deepEqual(cleanup, { kind: 'sandbox', browserId: made.browserId, runtime: 'fake' });
      assert.equal(fake.create.mock.calls[0].arguments[1].env.OYA_MAX_LIFETIME_MINUTES, '70');
    } finally {
      delete process.env.OYA_CLOUD_RUNTIME;
    }
  });

  it('removes a sandbox on the runtime it was made on, not the one configured now', async () => {
    assert.equal(await sandbox.removeSandbox('b-1', 'user-key', 'fake'), true);
    assert.equal(fake.find.mock.callCount(), 1);
  });

  it('refuses a browser name that would forge an env-file line', async () => {
    process.env.OYA_CLOUD_RUNTIME = 'fake';
    try {
      await assert.rejects(sandbox.createSandbox({ apiKey: 'user-key', name: 'a\nOYA_API_KEY=x' }), {
        status: Status.BAD_REQUEST,
      });
    } finally {
      delete process.env.OYA_CLOUD_RUNTIME;
    }
  });

  it('answers per key whether cloud browsers are set up, and what is missing', () => {
    assert.equal(sandbox.isConfigured('user-key'), true);
    assert.deepEqual(sandbox.missingSettings('user-key'), []);
    assert.equal(sandbox.isConfigured({}), false, 'an env object is still read as given');
    assert.deepEqual(sandbox.missingSettings({ OYA_CLOUD_RUNTIME: 'docker' }), [
      'OYA_CLOUD_IMAGE',
      'OYA_PUBLIC_WS_URL',
    ]);
  });
});

it('returns only public provisioning fields with the real assigned pod name', async () => {
  const prev = WORKERS.k8s;
  const runtime = process.env.OYA_CLOUD_RUNTIME;
  const image = process.env.OYA_CLOUD_IMAGE;
  process.env.OYA_CLOUD_RUNTIME = 'k8s';
  process.env.OYA_CLOUD_IMAGE = 'oya:test';
  WORKERS.k8s = { ...prev, create: async () => ({ id: 'unique', warmPod: 'oya-warm-slot' }) };
  try {
    const { createMany } = await import('../../../src/modules/browsers/lifecycle/provision.ts');
    const { created, failed } = await createMany('warm-operator', 'test', 1);
    assert.deepEqual(failed, []);
    const { browserId } = created[0];
    assert.deepEqual(created, [{ browserId, sandboxId: 'unique', sandboxName: 'oya-warm-slot', runtime: 'k8s' }]);
    assert.equal((await control().store.get('session', browserId)).cleanup.warmPod, 'oya-warm-slot');
  } finally {
    WORKERS.k8s = prev;
    restoreEnv('OYA_CLOUD_RUNTIME', runtime);
    restoreEnv('OYA_CLOUD_IMAGE', image);
  }
});

it('rejects invalid pool sizing before HTTP admission or direct provisioning charges quota', async () => {
  const changed = { OYA_CLOUD_RUNTIME: 'k8s', OYA_CLOUD_IMAGE: 'i', OYA_K8S_WARM_POOL_SIZE: 'oops' };
  const prior = Object.entries(changed).map(([name]) => [name, process.env[name]]);
  const reserve = mock.method(control(), 'reserve', async () => {
    throw Error('reserved');
  });
  try {
    Object.assign(process.env, changed);
    assert.throws(() => sandbox.checkSandboxLaunch('bad-size'), /Invalid OYA_K8S/);
    await assert.rejects(sandbox.createSandbox({ apiKey: 'bad-size' }), /Invalid OYA_K8S/);
    assert.equal(reserve.mock.callCount(), 0);
  } finally {
    for (const [name, value] of prior) restoreEnv(name, value);
  }
});
