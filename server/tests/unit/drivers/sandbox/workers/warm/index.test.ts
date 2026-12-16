/** Exercise concurrent admission and recovery through the real kubectl adapter with a private fake binary. */
import { it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fakeCli } from '../../../../support/fake-cli.ts';
import { claim, reconcile, sweepClaims } from '../../../../../../src/drivers/sandbox/workers/warm/index.ts';
import * as k8s from '../../../../../../src/drivers/sandbox/workers/k8s.ts';

const dir = mkdtempSync(join(tmpdir(), 'oya-cas-'));
const lock = join(dir, 'claim');
const config = { namespace: 'isolated', image: 'oya:test', warmSize: 1, ttlMinutes: 60 };
const labels = { 'oya-browser-id': 'abc', 'oya-browser': 'true', 'oya-owner': 'owner' };
const spec = {
  name: 'oya-browser-abc',
  labels,
  env: { OYA_API_KEY: 'synthetic-secret', OYA_BROWSER_ID: 'abc', OYA_PERSONA: 'private' },
  lifetimeMinutes: 70,
};
const service = {
  assertProvisioning: async () => {},
  store: { get: async () => ({ state: 'ready' }), load: async () => [[{ id: 'abc', body: { state: 'ready' } }]] },
};
const cli = fakeCli(
  'kubectl',
  `
const mode=process.env.FAKE_WARM;
const claimed=mode==='claimed';
const now=new Date().toISOString();
const pod={metadata:{name:'oya-warm-fixture',uid:'pod-1',resourceVersion:'14',creationTimestamp:now,
 labels:{'oya-warm':claimed?'claimed':'idle'},annotations:claimed?{'oya-browser-id':'abc','oya-owner':'owner'}:{}},
 spec:{activeDeadlineSeconds:5100,containers:[{image:'oya:test'}]},
 status:{phase:'Running',startTime:now,conditions:[{type:'Ready',status:mode==='pending'?'False':'True'}]}};
if(mode==='projected')pod.spec.containers[0].image='registry.example/browser@sha256:'+'a'.repeat(64);
if(mode==='stuck'){pod.status.phase='Failed';if(args[0]==='delete')fail('forbidden');}
if(mode==='first-race'&&args[1]==='configmap')reply('');
if(mode==='first-race'&&args[0]==='create')fail('Error from server (AlreadyExists): slot map exists');
if(mode==='denied'&&args[0]==='replace')fail('Error from server (Forbidden): nested (Conflict)');
if(mode==='confirm'&&args[0]==='replace'&&JSON.parse(stdin).metadata.resourceVersion==='14')fail('Error from server (Conflict): slot map changed');
if(mode==='stale'){
 if(args[1]==='configmap')reply({metadata:{resourceVersion:'10'},data:{slots:'[]',pending:'{}'}});
 if(args[0]==='replace'&&JSON.parse(stdin).metadata.resourceVersion==='10')fail('Error from server (Conflict): slot map changed');
}
if(mode==='other-filling'&&args[1]==='configmap')reply({metadata:{resourceVersion:'11'},data:{slots:'["oya-warm-fixture"]',pending:JSON.stringify({'oya-warm-fixture':Date.now()+75000})}});
if(args[0]==='get'&&args[1]==='configmap')reply({metadata:{resourceVersion:'11'},data:{slots:JSON.stringify([pod.metadata.name])}});
if(args[0]==='get'&&args[1]==='pods')reply({items:['other-filling','empty','confirm','first-race','denied'].includes(mode)?[]:[pod]});
if(args[0]==='get'&&args[1]==='pod')fail('(NotFound)');
if(args[0]==='patch'){
 const path=args[args.indexOf('--patch-file')+1];
 if(!files[path] || (fs.statSync(path).mode & 0o777)!==0o600)fail('expected private patch file');
 if(mode==='gone')fail('(NotFound)');
 if(mode==='timeout')fail('timed out');
 if(mode==='race')try{fs.writeFileSync(${JSON.stringify(lock)},'',{flag:'wx'});}catch{fail('(Conflict)');}
 const {metadata}=JSON.parse(files[path]);Object.assign(pod.metadata.labels,metadata.labels);reply(pod);
}
if(args[0]==='exec')reply(mode==='lost'?'uncertain':'accepted');
if(args[0]==='create'||args[0]==='replace')reply(pod);
if(args[0]==='delete')reply('deleted');
fail('unexpected call');
`,
);
beforeEach(() => {
  cli.reset();
  delete process.env.FAKE_WARM;
});
after(() => {
  delete process.env.FAKE_WARM;
  rmSync(dir, { recursive: true, force: true });
});
const calls = (verb) => cli.calls().filter((c) => c.args[0] === verb);
const patchPath = (call) => call.args[call.args.indexOf('--patch-file') + 1];
const patchBody = (call) => JSON.parse(call.files[patchPath(call)]);
it('keeps the existing runtime disabled unless explicitly configured', async () => {
  assert.equal(k8s.settings({ OYA_CLOUD_IMAGE: 'i' }).warmSize, undefined);
  for (const size of ['-1', '2.5', '21', 'bad'])
    await assert.rejects(k8s.create(k8s.settings({ OYA_CLOUD_IMAGE: 'i', OYA_K8S_WARM_POOL_SIZE: size }), spec));
});
it('only a winning replica delivers credentials after simultaneous claims', async () => {
  process.env.FAKE_WARM = 'race';
  const result = await Promise.all([claim(config, spec, service), claim(config, spec, service)]);
  assert.equal(result.filter(Boolean).length, 1);
  assert.equal(calls('exec').length, 1);
  const patch = patchBody(calls('patch')[0]);
  assert.equal(patch.metadata.uid, 'pod-1');
  assert.equal(patch.metadata.resourceVersion, '14');
  assert.equal(patch.metadata.labels['oya-warm'], 'claimed');
  assert.equal(patch.metadata.annotations['oya-owner'], 'owner');
  assert.ok(patch.spec.activeDeadlineSeconds >= 4200 && patch.spec.activeDeadlineSeconds < 5100);
  assert.deepEqual(JSON.parse(calls('exec')[0].stdin), { uid: 'pod-1', env: spec.env });
  assert.ok(cli.calls().every((c) => !c.args.join(' ').includes('synthetic-secret')));
  for (const call of calls('patch')) {
    assert.equal(call.stdin, '');
    assert.ok(!call.files[patchPath(call)].includes('synthetic-secret'));
    assert.ok(!call.args.join(' ').includes('oya-owner'));
    assert.ok(!existsSync(patchPath(call)));
  }
});
it('falls back to cold only when no ready worker exists', async () => {
  process.env.FAKE_WARM = 'pending';
  await k8s.create(config, spec);
  assert.deepEqual(
    calls('create').map((c) => JSON.parse(c.stdin).kind),
    ['Pod', 'Secret'],
  );
  assert.equal(calls('exec').length, 0);
});
it('treats a vanished pod as a definite miss without delivering credentials', async () => {
  process.env.FAKE_WARM = 'gone';
  assert.equal(await claim(config, spec, service), null);
  assert.equal(calls('exec').length, 0);
  assert.ok(!existsSync(patchPath(calls('patch')[0])));
});
it('does not launch a duplicate after a lost Kubernetes response', async () => {
  process.env.FAKE_WARM = 'timeout';
  await assert.rejects(k8s.create(config, spec), /timed out/);
  assert.ok(!existsSync(patchPath(calls('patch')[0])));
  assert.equal(calls('create').length, 0);
});
it('retires a cancelled claim before forwarding credentials', async () => {
  await assert.rejects(
    claim(config, spec, {
      assertProvisioning: async () => {
        throw Error();
      },
    }),
  );
  assert.equal(calls('exec').length, 0);
  assert.equal(calls('delete').length, 1);
});
it('destroys the assigned worker on an uncertain acknowledgement', async () => {
  process.env.FAKE_WARM = 'lost';
  await assert.rejects(claim(config, spec, service), /assignment failed/);
  assert.equal(calls('delete').length, 1);
  assert.equal(calls('create').length, 0);
});
it('recovers a claim by id after restart with the pool disabled', async () => {
  process.env.FAKE_WARM = 'claimed';
  const found = await k8s.find({ ...config, warmSize: 0 }, spec.name);
  assert.equal(found.labels['oya-owner'], 'owner');
  await found.destroy();
  assert.equal(calls('delete')[0].args[2], 'oya-warm-fixture');
});
it('reserves only missing capacity and creates no customer credentials', async () => {
  process.env.FAKE_WARM = 'empty';
  await reconcile(config);
  const map = JSON.parse(calls('replace')[0].stdin);
  assert.equal(map.metadata.resourceVersion, '11');
  const [name] = JSON.parse(map.data.slots);
  assert.equal(calls('create').length, 1);
  const pod = JSON.parse(calls('create')[0].stdin);
  assert.equal(pod.metadata.name, name);
  assert.equal(pod.spec.automountServiceAccountToken, false);
  assert.equal(pod.metadata.labels['oya-owner'], undefined);
  assert.equal(pod.spec.containers[0].envFrom, undefined);
  assert.equal(pod.spec.containers[0].env[0].valueFrom.fieldRef.fieldPath, 'metadata.uid');
  assert.ok(pod.spec.containers[0].startupProbe);
});
it('drains an unclaimed pod only after a versioned transition', async () => {
  await reconcile({ ...config, warmSize: 0 });
  assert.equal(patchBody(calls('patch')[0]).metadata.labels['oya-warm'], 'draining');
  assert.equal(calls('delete').length, 1);
});
it('respects active sessions while disabled and reaps orphaned claims', async () => {
  process.env.FAKE_WARM = 'claimed';
  const drain = { ...config, warmSize: 0 };
  await sweepClaims(drain, service);
  assert.equal(calls('delete').length, 0);
  await sweepClaims(drain, { store: { get: async () => null, load: async () => [] } });
  assert.equal(calls('delete').length, 1);
});

it('preserves a reserved slot while a different replica is still creating its pod', async () => {
  process.env.FAKE_WARM = 'other-filling';
  await reconcile(config);
  assert.equal(calls('create').length, 0);
  assert.equal(calls('replace').length, 0);
});
it('keeps invalid configuration from blocking cleanup', async () => {
  process.env.FAKE_WARM = 'claimed';
  const invalid = k8s.settings({ OYA_CLOUD_IMAGE: 'i', OYA_K8S_WARM_POOL_SIZE: 'oops' });
  const found = await k8s.find(invalid, spec.name);
  await found.destroy();
  assert.equal(calls('delete').length, 1);
});

it('does not replace a failed pod until deletion succeeds and disappearance is observed', async () => {
  process.env.FAKE_WARM = 'stuck';
  for (let i = 0; i < 3; i++) await assert.rejects(reconcile(config), /Incomplete/);
  assert.equal(calls('create').length, 0);
  process.env.FAKE_WARM = 'empty';
  await reconcile(config);
  assert.equal(calls('create').length, 1);
  const confirmed = JSON.parse(calls('replace').at(-1).stdin);
  assert.deepEqual(JSON.parse(confirmed.data.pending), {});
});

it('leaves a newly filled pod alone if another replica changed the slots before the pod list', async () => {
  process.env.FAKE_WARM = 'stale';
  await reconcile({ ...config, warmSize: 0 });
  assert.equal(calls('patch').length, 0);
  assert.equal(calls('delete').length, 0);
});

it('drops a losing initial reservation without starting a browser', async () => {
  process.env.FAKE_WARM = 'first-race';
  await reconcile(config);
  assert.deepEqual(
    calls('create').map((c) => JSON.parse(c.stdin).kind),
    ['ConfigMap'],
  );
  assert.equal(calls('replace').length, 0);
});

it('never repeats creation or overwrites a newer map after losing confirmation', async () => {
  process.env.FAKE_WARM = 'confirm';
  await reconcile(config);
  assert.equal(calls('create').length, 1);
  assert.equal(calls('replace').length, 2);
  assert.equal(calls('delete').length, 0);
});

it('surfaces denied reservations and leaves the reserve untouched', async () => {
  process.env.FAKE_WARM = 'denied';
  await assert.rejects(reconcile(config), /Forbidden/);
  assert.equal(calls('create').length, 0);
});

const routed = { ...config, workerRouteSecret: 'oya-route-' + 'a'.repeat(32) };
it('binds standby TLS routing before assignment without accepting customer settings', async () => {
  process.env.FAKE_WARM = 'empty';
  await reconcile(routed);
  const pod = JSON.parse(calls('create')[0].stdin).spec;
  assert.equal(pod.hostAliases, undefined);
  assert.equal(pod.containers[0].envFrom, undefined);
  const [uid, ...routes] = pod.containers[0].env;
  assert.equal(uid.valueFrom.fieldRef.fieldPath, 'metadata.uid');
  assert.deepEqual(
    routes,
    ['OYA_WORKER_WS_URL', 'OYA_WORKER_SERVICE_IP'].map((key) => ({
      name: key,
      valueFrom: { secretKeyRef: { name: routed.workerRouteSecret, key } },
    })),
  );
});
it('rechecks cached public candidates after opt-in and retires them without assignment', async () => {
  await reconcile(config);
  cli.reset();
  assert.equal(await claim(routed, spec, service), null);
  assert.equal(calls('patch').length, 0);
  await reconcile(routed);
  assert.equal(patchBody(calls('patch')[0]).metadata.labels['oya-warm'], 'draining');
  assert.equal(calls('delete').length, 1);
  assert.equal(calls('exec').length, 0);
});

const pinned = (digit) => 'registry.example/browser@sha256:' + digit.repeat(64);
it('replenishes using the projected image instead of the startup digest', async () => {
  process.env.FAKE_WARM = 'empty';
  await reconcile({ ...config, image: pinned('a'), readProjectedImage: async () => pinned('b') });
  assert.equal(calls('create').length, 1);
  assert.equal(JSON.parse(calls('create')[0].stdin).spec.containers[0].image, pinned('b'));
});

it('a missing projection never drains standby capacity', async () => {
  await assert.rejects(reconcile({ ...config, image: pinned('a'), readProjectedImage: async () => '' }), {
    status: 503,
  });
  for (const verb of ['patch', 'delete', 'replace', 'create']) assert.equal(calls(verb).length, 0);
});

it('a claim rechecks the projected image before accepting a stale hint or discovery result', async () => {
  process.env.FAKE_WARM = 'projected';
  const prior = { ...config, image: pinned('a') };
  await reconcile(prior);
  cli.reset();
  const result = await claim({ ...prior, readProjectedImage: async () => pinned('b') }, spec, service);
  assert.equal(result, null);
  assert.equal(calls('patch').length, 0);
  assert.equal(calls('exec').length, 0);
});

it('uses the projected digest for a cold Kubernetes launch too', async () => {
  process.env.FAKE_WARM = 'empty';
  await k8s.create({ ...config, image: pinned('a'), readProjectedImage: async () => pinned('b') }, spec);
  const [pod] = calls('create').map((c) => JSON.parse(c.stdin));
  assert.equal(pod.spec.containers[0].image, pinned('b'));
});

it('can drain an existing reserve even when the image mount disappears', async () => {
  await reconcile({ ...config, warmSize: 0, readProjectedImage: async () => '' });
  assert.equal(calls('delete').length, 1);
  assert.equal(calls('create').length, 0);
});
