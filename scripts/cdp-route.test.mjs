/** Exercise isolated listener promotion, refusal and recovery without a real cluster or provider. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPlan } from '../k8s/cdp-direct/dns.mjs';
import { DIRECT, HOST, LEGACY, ROUTE, WORKER } from '../k8s/cdp-direct/limits.mjs';
import { checkListener, pointsTo } from '../k8s/cdp-direct/probe.mjs';
import { addresses, change, consumers } from '../k8s/cdp-direct/route.mjs';

const shared = '192.0.2.1';
const worker = '192.0.2.2';
const status = (ip) => ({ loadBalancer: { ingress: [{ ip }] } });
const ingress = { status: status(shared) };
const spec = {
  type: 'LoadBalancer',
  externalTrafficPolicy: 'Local',
  selector: { app: 'worker-direct' },
  loadBalancerIP: worker,
};
const service = { status: status(worker), spec };
const existing = { metadata: { uid: 'original', resourceVersion: 'old' }, data: { route: DIRECT } };

/** A cluster double recording write preconditions without applying them. */
function cluster(current) {
  const writes = [];
  const api = async (method, path, body) => (method === 'GET' ? current : writes.push({ method, path, body }));
  return { writes, api };
}

test('only the previously reserved, distinct worker address is eligible', () => {
  assert.deepEqual(addresses(ingress, service), { shared, worker });
  assert.throws(() => addresses(service, service));
  assert.throws(() => addresses(ingress, { ...service, status: status('192.0.2.3') }));
  assert.throws(() => addresses(ingress, { ...service, spec: { ...spec, selector: { app: 'server' } } }));
  assert.throws(() => addresses(ingress, { ...service, spec: { ...spec, externalTrafficPolicy: 'Cluster' } }));
});

test('DNS must resolve exclusively to the verified isolated address', async () => {
  await pointsTo(HOST, worker, async () => [worker]);
  for (const ips of [[], [worker, shared], [shared]]) await assert.rejects(pointsTo(HOST, worker, async () => ips));
});

test('only the new ticket listener may forward a correctly shaped but invalid ticket to the gateway', async () => {
  const fake = async (_, host, path) => {
    if (host === WORKER || (path !== '/connect' && !path.includes('?'))) return 404;
    if (path === '/connect') return 400;
    assert.match(path, /^\/connect\?ticket=[a-zA-Z0-9_-]{43}&browser=probe$/);
    return 401;
  };
  await checkListener(worker, fake);
  for (const code of [101, 200, 302, 400, 404, 503]) {
    await assert.rejects(checkListener(worker, (...args) => (args[2].includes('?') ? code : fake(...args))));
  }
});

/** The only acceptable existing resource is the independently verified worker record. */
function record(key, name, action) {
  const after = { name, type: 'A', proxied: false, content: worker, zone_id: 'zone' };
  return { address: 'cloudflare_dns_record.' + key + '[0]', change: { actions: [action], after } };
}

test('the DNS plan may add the customer name but never adopt, alter or replace the worker record', () => {
  const callback = record('worker', WORKER, 'no-op');
  const endpoint = record('cdp', HOST, 'create');
  const check = (...changes) => checkPlan({ resource_changes: changes }, worker, 'zone');
  check(callback, endpoint);
  check(callback, record('cdp', HOST, 'no-op'));
  assert.throws(() => check(endpoint));
  assert.throws(() => check(record('worker', WORKER, 'update'), endpoint));
  assert.throws(() => check(callback, record('cdp', HOST, 'delete')));
  assert.throws(() => check(callback, record('cdp', WORKER, 'create')));
  assert.throws(() => check(callback, endpoint, record('extra', HOST, 'create')));
  endpoint.change.after.content = shared;
  assert.throws(() => check(callback, endpoint));
});

test('verification failure cannot create or change a switch', async () => {
  const { api, writes } = cluster(null);
  await assert.rejects(
    change(api, DIRECT, async () => {
      throw Error();
    }),
  );
  assert.equal(writes.length, 0);
});

test('initial activation creates one switch only after verification', async () => {
  const { api, writes } = cluster(null);
  await change(api, DIRECT, async () => assert.equal(writes.length, 0));
  assert.equal(writes.length, 1);
  assert.equal(writes[0].method, 'POST');
  assert.equal(writes[0].body.metadata.name, ROUTE);
  assert.deepEqual(writes[0].body.data, { route: DIRECT });
});

test('rollback needs no healthy listener and cannot overwrite a concurrent change', async () => {
  const { api, writes } = cluster(existing);
  await change(api, LEGACY, assert.fail);
  assert.deepEqual(writes[0].body, [
    { op: 'test', path: '/metadata/uid', value: 'original' },
    { op: 'test', path: '/metadata/resourceVersion', value: 'old' },
    { op: 'replace', path: '/data/route', value: LEGACY },
  ]);
  assert.equal(writes.length, 1);
});

test('a retry leaves the selected route alone and unknown settings fail closed', async () => {
  const { api, writes } = cluster(existing);
  await change(api, DIRECT, async () => {});
  await assert.rejects(change(api, 'unknown', assert.fail));
  assert.equal(writes.length, 0);
});

test('an incomplete listener rollout or absent route projection blocks promotion', async () => {
  const deployment = (name, config) => ({
    metadata: { generation: 2 },
    status: { observedGeneration: 2, replicas: 1, updatedReplicas: 1, availableReplicas: 1 },
    spec: { replicas: 1, template: { spec: { volumes: [{ name, configMap: { name: config } }] } } },
  });
  const listener = deployment('cdp-config', 'cdp-listener-hash');
  const server = deployment('cdp-route', ROUTE);
  const projection = { name: 'cdp-route', mountPath: '/var/run/oya/cdp', readOnly: true };
  server.spec.template.spec.containers = [
    {
      name: 'server',
      volumeMounts: [projection],
      env: [{ name: 'OYA_CDP_ROUTE_FILE', value: '/var/run/oya/cdp/route' }],
    },
  ];
  const api = async (_, path) => (path.endsWith('/server') ? server : listener);
  await consumers(api);
  listener.status.availableReplicas = 0;
  await assert.rejects(consumers(api));
  listener.status.availableReplicas = 1;
  projection.subPath = 'route';
  await assert.rejects(consumers(api));
  delete projection.subPath;
  server.spec.template.spec.volumes = [];
  await assert.rejects(consumers(api));
});

test('a retry never reports an older direct selection after another operator rolls back', async () => {
  for (const next of [
    { ...existing, metadata: { ...existing.metadata, resourceVersion: 'new' }, data: { route: LEGACY } },
    { ...existing, metadata: { ...existing.metadata, uid: 'other' } },
    { ...existing, metadata: { ...existing.metadata, resourceVersion: 'new' } },
    null,
  ]) {
    let selected = existing;
    const api = async (method) => {
      assert.equal(method, 'GET');
      return selected;
    };
    await assert.rejects(
      change(api, DIRECT, async () => {
        selected = next;
      }),
    );
  }
});
