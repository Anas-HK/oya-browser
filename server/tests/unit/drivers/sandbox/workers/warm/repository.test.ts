/**
 * Unit tests for the warm pool's repository when the cluster can be called directly: the claim's
 * patch and delivery go to the API server and spawn no kubectl, and a direct failure is never
 * replayed through kubectl. The kubectl path itself is pinned in index.test.ts.
 */
import { it, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeCli } from '../../../../support/fake-cli.ts';
import { frame, kubeServer, succeeded } from '../../../../support/kube-server.ts';
import { claim } from '../../../../../../src/drivers/sandbox/workers/warm/index.ts';
import { change, deliver } from '../../../../../../src/drivers/sandbox/workers/warm/repository.ts';

const config = { namespace: 'isolated', image: 'oya:test', warmSize: 1, ttlMinutes: 60 };
const now = new Date().toISOString();
const pod = {
  metadata: {
    name: 'oya-warm-fixture',
    uid: 'pod-1',
    resourceVersion: '14',
    creationTimestamp: now,
    labels: { 'oya-warm': 'idle' },
  },
  spec: { activeDeadlineSeconds: 5100, containers: [{ image: 'oya:test' }] },
  status: { phase: 'Running', startTime: now, conditions: [{ type: 'Ready', status: 'True' }] },
};
const spec = {
  name: 'oya-browser-abc',
  labels: { 'oya-browser-id': 'abc', 'oya-browser': 'true', 'oya-owner': 'owner' },
  env: { OYA_API_KEY: 'synthetic-secret', OYA_BROWSER_ID: 'abc' },
  lifetimeMinutes: 70,
};
const service = { assertProvisioning: async () => {} };

/** What the fake API server does next. */
const mode = { patch: 200, execOk: true, said: 'accepted' };
const failed = [frame(3, '{"status":"Failure"}')];
const api = await kubeServer({
  patch: () => ({ status: mode.patch, body: pod }),
  exec: () => (mode.execOk ? succeeded(mode.said) : failed),
});
const ca = api.tls.cert.toString('base64');
const view = {
  clusters: [{ cluster: { server: `https://localhost:${api.cluster.port}`, 'certificate-authority-data': ca } }],
  users: [{ user: { token: 'operator-token' } }],
};
// At module scope, not in a hook: a hook's own `after` would take the fake off PATH before any test ran,
// and the real kubectl would be called with whatever context this machine has.
const cli = fakeCli(
  'kubectl',
  `if(args[0]==='config')reply(${JSON.stringify(JSON.stringify(view))});
   if(args[0]==='get')reply({items:[${JSON.stringify(pod)}]});
   reply('');`,
);
after(() => api.stop());
beforeEach(() => {
  Object.assign(mode, { patch: 200, execOk: true, said: 'accepted' });
  api.seen.patches.length = api.seen.execs.length = 0;
  cli.reset();
});

/** The kubectl subcommands spawned since the last reset, leaving out the one-time configuration read. */
const spawned = () =>
  cli
    .calls()
    .map((call) => call.args[0])
    .filter((verb) => verb !== 'config');

it('a direct claim patches and delivers without spawning kubectl', async () => {
  assert.equal((await change(config, pod, { 'oya-warm': 'claimed' })).metadata.uid, 'pod-1');
  await deliver(config, pod, spec.env);
  assert.deepEqual(spawned(), []);
  assert.deepEqual([api.seen.patches.length, api.seen.execs.length], [1, 1]);
  assert.equal(api.seen.patches[0].headers.authorization, 'Bearer operator-token');
});

it('sends the same fenced patch kubectl was given', async () => {
  await change(config, pod, { 'oya-warm': 'claimed' }, { 'oya-owner': 'owner' }, 4200);
  assert.deepEqual(JSON.parse(api.seen.patches[0].body), {
    metadata: {
      uid: 'pod-1',
      resourceVersion: '14',
      labels: { 'oya-warm': 'claimed' },
      annotations: { 'oya-owner': 'owner' },
    },
    spec: { activeDeadlineSeconds: 4200 },
  });
});

it('a lost version race is a miss, so the claim falls through to discovery', async () => {
  mode.patch = 409;
  assert.equal(await change(config, pod, { 'oya-warm': 'claimed' }), null);
});

it('a direct failure is never replayed through kubectl', async () => {
  mode.patch = 500;
  await assert.rejects(change(config, pod, { 'oya-warm': 'claimed' }), /Kubernetes patch failed \(500\)/);
  assert.deepEqual(spawned(), []);
  assert.equal(api.seen.patches.length, 1);
});

it('a worker that answers anything but the acknowledgement fails delivery', async () => {
  mode.said = 'rejected';
  await assert.rejects(deliver(config, pod, spec.env), /Worker did not acknowledge assignment/);
});

it('a delivery command that exits non-zero fails delivery', async () => {
  mode.execOk = false;
  await assert.rejects(deliver(config, pod, spec.env), /Kubernetes exec failed/);
});

it('a failed direct delivery deletes the pod and names no credential', async () => {
  mode.execOk = false;
  await assert.rejects(claim(config, spec, service), (error: Error) => {
    assert.equal(error.message, 'Worker assignment failed');
    return true;
  });
  assert.deepEqual(spawned(), ['get', 'delete']);
});
