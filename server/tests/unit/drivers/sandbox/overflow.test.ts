/** Exercise hosted overflow through real admission, fake Kubernetes and a recording Daytona worker. */
import { it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { ownDataDir, restoreEnv } from '../../support/data-dir.ts';
import { fakeCli } from '../../support/fake-cli.ts';

ownDataDir('oya-overflow-');
const { createSandbox, removeSandbox, listSandboxBrowsers } = await import('../../../../src/drivers/sandbox.ts');
const { control, hash } = await import('../../../../src/modules/control/service.ts');
const { WORKERS } = await import('../../../../src/drivers/sandbox/worker.ts');
const keyConfig = await import('../../../../src/modules/config/service.ts');
const settings = {
  OYA_CLOUD_RUNTIME: 'k8s',
  OYA_CLOUD_IMAGE: 'oya:test',
  OYA_K8S_WARM_POOL_SIZE: '1',
  OYA_K8S_WARM_FALLBACK: 'daytona',
  OYA_CLOUD_API_KEY: 'operator',
  OYA_CLOUD_SNAPSHOT: 'snapshot',
  OYA_PUBLIC_WS_URL: 'wss://public.example/ws',
  OYA_WORKER_WS_URL: 'wss://fast.example/ws',
  OYA_CLOUD_SANDBOX_TTL_MINUTES: '60',
  FAKE_RESULT: 'empty',
};
const prior = Object.entries(settings).map(([k]) => [k, process.env[k]]);
const original = { ...WORKERS };
const kube = fakeCli(
  'kubectl',
  `
const now=new Date().toISOString();
const pod={metadata:{name:'oya-warm-1',uid:'uid',resourceVersion:'11',creationTimestamp:now,labels:{'oya-warm':'idle'}},
spec:{activeDeadlineSeconds:5100,containers:[{image:'oya:test'}]},status:{phase:'Running',startTime:now,conditions:[{type:'Ready',status:'True'}]}};
const result=process.env.FAKE_RESULT;
if(args[0]==='get')reply({items:result==='empty'?[]:[pod]});
if(args[0]==='patch'){
 if(result==='uncertain')fail('timeout');
 if(result==='lost')fail('(Conflict)');
 reply(pod);
}
if(args[0]==='exec')reply(result==='delivery'?'unknown':'accepted');
if(args[0]==='delete')reply('done');
fail('unexpected call');
`,
);
let daytona;
let cold;
beforeEach(() => {
  Object.assign(process.env, settings);
  kube.reset();
  daytona = mock.fn(async () => ({ id: 'overflow' }));
  cold = mock.fn(async () => ({ id: 'cold' }));
  WORKERS.daytona = { ...original.daytona, create: daytona };
  WORKERS.k8s = { ...original.k8s, create: cold, list: async () => [] };
});
afterEach(() => {
  mock.restoreAll();
  Object.assign(WORKERS, original);
  for (const [k, v] of prior) restoreEnv(k, v);
});
it('reuses admission and enrollment, then inventories and deletes on the original operator account', async () => {
  const apiKey = 'shared';
  const reserve = mock.method(control(), 'reserve');
  const result = await createSandbox({ apiKey, persona: 'test-profile' });
  assert.equal(reserve.mock.callCount(), 1);
  assert.equal(result.runtime, 'daytona');
  assert.equal(cold.mock.callCount(), 0);
  assert.equal(daytona.mock.callCount(), 1);
  const [account, spec] = daytona.mock.calls[0].arguments;
  const row = await control().store.get('session', result.browserId);
  assert.equal(account.apiKey, 'operator');
  assert.equal(row.enrollmentHash, hash(spec.env.OYA_ENROLLMENT_TOKEN));
  assert.equal(row.cleanup.operatorAccount, true);
  assert.equal(row.cleanup.runtime, 'daytona');
  assert.equal(spec.env.OYA_PERSONA, 'test-profile');
  assert.equal(spec.env.OYA_WORKER_WS_URL, settings.OYA_WORKER_WS_URL);
  delete process.env.OYA_K8S_WARM_FALLBACK;
  await keyConfig.set(apiKey, { daytona_api_key: 'customer', daytona_snapshot: 'own' });
  const destroy = mock.fn(async () => {});
  const sandbox = { labels: spec.labels, state: 'running', destroy };
  WORKERS.daytona.list = async (config) => {
    assert.equal(config.apiKey, 'operator');
    return [sandbox, { ...sandbox, labels: { ...spec.labels, 'oya-browser-id': 'other' } }];
  };
  WORKERS.daytona.find = async (config) => {
    assert.equal(config.apiKey, 'operator');
    return sandbox;
  };
  const rows = await listSandboxBrowsers(apiKey);
  assert.deepEqual(
    rows.map((r) => r.id),
    [result.browserId],
  );
  assert.equal(await removeSandbox(result.browserId, apiKey), true);
  assert.equal(destroy.mock.callCount(), 1);
});
it('uses the ready worker without a second launch', async () => {
  process.env.FAKE_RESULT = 'warm';
  const made = await createSandbox({ apiKey: 'warm' });
  assert.equal(made.sandboxName, 'oya-warm-1');
  assert.equal(daytona.mock.callCount(), 0);
});
it('only a definite conflict permits an overflow launch after a claim race', async () => {
  process.env.FAKE_RESULT = 'lost';
  assert.equal((await createSandbox({ apiKey: 'lost' })).runtime, 'daytona');
  assert.equal(daytona.mock.callCount(), 1);
});
for (const mode of ['uncertain', 'delivery'])
  it('never creates a second worker after ' + mode, async () => {
    process.env.FAKE_RESULT = mode;
    await assert.rejects(createSandbox({ apiKey: mode }), /timeout|assignment failed/);
    assert.equal(daytona.mock.callCount(), 0);
    assert.equal(cold.mock.callCount(), 0);
  });
it('rejects cancellation between the primary reservation and the miss', async () => {
  const log = mock.method(console, 'error', () => {});
  const apiKey = 'cancel';
  const service = control();
  const update = service.update.bind(service);
  mock.method(service, 'update', async (...args) => {
    const x = await update(...args);
    if (args[2].enrollmentHash) await service.cancel(apiKey, args[1]);
    return x;
  });
  await assert.rejects(createSandbox({ apiKey }), /reservation changed/);
  assert.equal(log.mock.callCount(), 0);
  assert.equal(daytona.mock.callCount(), 0);
});
it('keeps explicit tenant selections, personal accounts and disabled pools on their requested runtime', async () => {
  await keyConfig.set('explicit', { sandbox_runtime: 'k8s' });
  await keyConfig.set('personal', { daytona_api_key: 'own', daytona_snapshot: 'own' });
  for (const apiKey of ['explicit', 'personal']) assert.equal((await createSandbox({ apiKey })).runtime, 'k8s');
  process.env.OYA_K8S_WARM_POOL_SIZE = '0';
  assert.equal((await createSandbox({ apiKey: 'off' })).runtime, 'k8s');
  assert.equal(daytona.mock.callCount(), 0);
  assert.equal(cold.mock.callCount(), 3);
});

it('keeps customer input validation out of browser failure alerts', async () => {
  const log = mock.method(console, 'error', () => {});
  await assert.rejects(createSandbox({ apiKey: 'invalid', name: 'bad\nname' }), { status: 400 });
  assert.equal(log.mock.callCount(), 0);
});
it('records only a fixed signal for a provider failure', async () => {
  const log = mock.method(console, 'error', () => {});
  WORKERS.daytona.create = async () => {
    throw Error('private provider details');
  };
  await assert.rejects(createSandbox({ apiKey: 'provider-error' }), /private provider details/);
  assert.deepEqual(
    log.mock.calls.map((c) => c.arguments),
    [['OYA_HOSTED_LAUNCH_FAILED']],
  );
});

for (const failed of ['k8s', 'daytona', 'both']) {
  it('preserves healthy inventory and reports one sanitized refresh failure for ' + failed, async () => {
    const apiKey = 'inventory-' + failed;
    const log = mock.method(console, 'warn', () => {});
    const { browserId } = await createSandbox({ apiKey });
    const labels = daytona.mock.calls[0].arguments[1].labels;
    const list = (runtime, id) => async () => {
      if (failed === runtime || failed === 'both') throw Error('private error');
      return [{ labels: { ...labels, 'oya-browser-id': id }, state: 'running' }];
    };
    WORKERS.daytona.list = list('daytona', browserId);
    WORKERS.k8s.list = list('k8s', 'primary');
    const rows = await listSandboxBrowsers(apiKey);
    const expected = { k8s: [browserId], daytona: ['primary'], both: [] };
    assert.deepEqual(
      rows.map((x) => x.id),
      expected[failed],
    );
    assert.deepEqual(
      log.mock.calls.map((c) => c.arguments),
      [['[sandbox] Inventory refresh failed: provider unavailable']],
    );
  });
}
