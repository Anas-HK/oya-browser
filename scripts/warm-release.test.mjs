/** Simulate Kubernetes revisions, interrupted writes and operator changes without touching a cluster. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { release } from '../k8s/warm-pool/release/rollout.mjs';
import { isolated } from '../k8s/warm-pool/release/workers.mjs';
import { DEPLOYMENT, IMAGE, PODS, RUNTIME, SOURCE, SERVER_PODS } from '../k8s/warm-pool/release/limits.mjs';

const env = { GITHUB_REF_NAME: 'v1.2.3' };
const oldImage = 'fixture/old';
const nextImage = 'fixture/new';
const privateRoute = 'oya-route-' + 'a'.repeat(32);
const encode = (value) => Buffer.from(value).toString('base64');
const decode = (value) => Buffer.from(value, 'base64').toString();
const ready = { phase: 'Running', conditions: [{ type: 'Ready', status: 'True' }] };

/** Private callback, pool settings and an unknown key must all survive both forward and rollback patches. */
function secret() {
  const data = {
    OYA_CLOUD_RUNTIME: 'k8s',
    OYA_K8S_NAMESPACE: 'oya-browsers',
    OYA_CLOUD_IMAGE: oldImage,
    OYA_K8S_WARM_POOL_SIZE: '1',
    OYA_K8S_WORKER_ROUTE_SECRET: privateRoute,
    OYA_K8S_WARM_FALLBACK: 'daytona',
    extra: 'hidden',
  };
  return {
    metadata: { uid: 'runtime', resourceVersion: '1' },
    data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, encode(v)])),
  };
}

/** Model the versioned deployment after the normal production rollout. */
function deployment() {
  const valueFrom = { secretKeyRef: { name: 'oya-worker-runtime', key: IMAGE } };
  const server = {
    name: 'server',
    image: SOURCE + '-server:' + env.GITHUB_REF_NAME,
    env: [
      { name: IMAGE, valueFrom },
      { name: 'OYA_K8S_PROJECTED_IMAGE', value: '1' },
    ],
    volumeMounts: [{ name: 'worker-image', mountPath: '/var/run/oya/worker', readOnly: true }],
  };
  const secret = { secretName: 'oya-worker-runtime', items: [{ key: IMAGE, path: 'image' }] };
  const volumes = [{ name: 'worker-image', secret }];
  return {
    metadata: { uid: 'control', generation: 1 },
    status: { replicas: 1, availableReplicas: 1, updatedReplicas: 1, observedGeneration: 1 },
    spec: {
      replicas: 1,
      template: { metadata: { annotations: { preserve: 'yes' } }, spec: { containers: [server], volumes } },
    },
  };
}

/** Return a standby like the real pod factory after reconciliation has picked up the active Secret. */
function worker(state) {
  const pod = isolated({ image: decode(state.secret.data[IMAGE]), workerRouteSecret: privateRoute });
  pod.metadata.labels = { 'oya-warm': 'idle' };
  return { ...pod, status: ready };
}

/** In-memory API enforces revision preconditions on the same paths used by the real client. */
function fixture() {
  const state = { secret: secret(), deployment: deployment(), writes: [], mirrors: 0, probes: 0 };
  function patch(path, ops) {
    state.writes.push(path);
    const obj = path === RUNTIME ? state.secret : state.deployment;
    for (const { op, path: key, value } of ops) {
      const parts = key.split('/').slice(1);
      const last = parts.pop();
      const root = parts.reduce((v, k) => v[k], obj);
      if (op === 'test') {
        if (value !== root[last]) throw Object.assign(Error('conflict'), { status: 422 });
      } else root[last] = value;
    }
    if (path === RUNTIME) obj.metadata.resourceVersion = String(Number(obj.metadata.resourceVersion) + 1);
    else obj.status.observedGeneration = ++obj.metadata.generation;
    return structuredClone(obj);
  }
  function call(method, path, body) {
    if (method === 'PATCH' && [RUNTIME].includes(path)) return patch(path, body);
    if (method === 'GET' && path === RUNTIME) return state.secret;
    if (method === 'GET' && path === PODS + '?labelSelector=oya-release-check')
      return { items: state.pod ? [state.pod] : [] };
    if (method === 'GET' && path === DEPLOYMENT) return state.deployment;
    if (method === 'GET' && path === SERVER_PODS)
      return { items: [{ metadata: { uid: 'serving' }, spec: state.deployment.spec.template.spec, status: ready }] };
    if (method === 'GET' && path === PODS + '?labelSelector=oya-warm%3Didle') return { items: [worker(state)] };
    if (method === 'POST' && path === PODS) {
      state.probes++;
      state.pod = structuredClone(body);
      Object.assign(state.pod.metadata, { uid: 'probe', resourceVersion: '2' });
      state.pod.status = ready;
      return state.pod;
    }
    if (state.pod && path === PODS + '/' + state.pod.metadata.name) {
      if (method === 'GET') return state.pod;
      if (method === 'DELETE') {
        assert.deepEqual(body.preconditions, { uid: 'probe', resourceVersion: '2' });
        state.pod = null;
        return {};
      }
    }
    throw Error('unexpected call');
  }
  const api = async (method, path, body) => {
    if (method === 'PATCH' && path === RUNTIME + '?fieldManager=oya-runtime') path = RUNTIME;
    const perform = () => structuredClone(call(method, path, body));
    return state.intercept ? state.intercept({ method, path, body, perform }) : perform();
  };
  const wait = async (ms, check) => {
    if (!(await check())) throw Error('timeout in hidden fixture');
  };
  const publish = async () => {
    state.mirrors++;
    return nextImage;
  };
  state.run = (overrides = {}) => release(api, env, { publish, wait, ...overrides });
  return state;
}

test('changes only the image, waits for a replacement and does not restart again on retry', async () => {
  const f = fixture();
  assert.deepEqual(await f.run(), { ok: true, message: 'v1.2.3. Worker image updated. Verified 1 idle worker.' });
  assert.deepEqual(f.secret.data, { ...secret().data, [IMAGE]: encode(nextImage) });
  assert.equal(f.deployment.spec.template.metadata.annotations.preserve, 'yes');
  assert.match((await f.run()).message, /Worker image already current. Readiness verified for 1 idle worker/);
  assert.equal(f.probes, 1);
  assert.deepEqual(f.writes, [RUNTIME]);
  assert.equal(f.pod, null);
});

for (const mode of ['absent', 'drain', 'disabled'])
  test('leaves ' + mode + ' pools alone', async () => {
    const f = fixture();
    if (mode === 'absent') f.secret = null;
    if (mode === 'drain') f.secret.data.OYA_CLOUD_RUNTIME = encode('daytona');
    if (mode === 'disabled') f.secret.data.OYA_K8S_WARM_POOL_SIZE = encode('0');
    assert.match((await f.run()).message, /Skipped/);
    assert.equal(f.mirrors, 0);
    assert.deepEqual(f.writes, []);
  });

test('a failed image copy is private and cannot change the pool', async () => {
  const f = fixture();
  const r = await f.run({
    publish: async () => {
      throw Error('hidden fixture');
    },
  });
  assert.equal(r.ok, false);
  assert.doesNotMatch(r.message, /hidden/);
  assert.equal(f.probes, 0);
  assert.deepEqual(f.writes, []);
});

test('probe uses the worker security policy with no assignment identity or shared selectors', () => {
  const p = isolated({ image: nextImage, workerRouteSecret: privateRoute });
  assert.deepEqual(Object.keys(p.metadata.labels), ['oya-release-check']);
  assert.equal(p.spec.automountServiceAccountToken, false);
  const [c] = p.spec.containers;
  assert.equal(c.envFrom, undefined);
  assert.deepEqual(c.securityContext.capabilities.drop, ['ALL']);
  assert.equal(c.env.filter((x) => x.valueFrom.secretKeyRef?.name === privateRoute).length, 2);
  assert.ok(c.startupProbe.exec.command.join(' ').includes('claim.sock'));
});

for (const mode of ['lost create', 'not ready', 'replaced'])
  test('cleans only its own probe on ' + mode, async () => {
    const f = fixture();
    f.intercept = ({ method, path, perform }) => {
      const result = perform();
      if (method === 'POST' && mode === 'lost create') throw Error();
      if (method === 'GET' && path.startsWith(PODS + '/')) {
        if (mode === 'not ready') result.status.phase = 'Pending';
        if (mode === 'replaced') result.metadata.uid = 'someone-else';
      }
      return result;
    };
    assert.equal((await f.run()).ok, false);
    assert.equal(Boolean(f.pod), mode === 'replaced');
    assert.deepEqual(f.writes, []);
  });

test('one apply may leave a terminating controller beyond rollout success, so wait before publishing', async () => {
  const f = fixture();
  let controllerReads = 0;
  f.intercept = ({ method, path, perform }) => {
    if (method === 'PATCH') assert.equal(controllerReads, 2);
    const result = perform();
    if (path === SERVER_PODS && ++controllerReads === 1) {
      result.items.push({ metadata: { deletionTimestamp: 'pending' }, status: ready });
    }
    return result;
  };
  const wait = async (_, check) => {
    if (!(await check())) assert.equal(await check(), true);
  };
  assert.equal((await f.run({ wait })).ok, true);
  assert.deepEqual(f.writes, [RUNTIME]);
});

test('an old or terminating controller cannot refresh the runtime even if Kubernetes reports rollout success', async () => {
  const f = fixture();
  f.intercept = ({ path, perform }) => {
    const result = perform();
    if (path === SERVER_PODS) result.items[0].metadata.deletionTimestamp = 'pending';
    return result;
  };
  assert.equal((await f.run()).ok, false);
  assert.deepEqual(f.writes, []);
});

test('refuses multiple desired server replicas until the pool supports overlapping controllers', async () => {
  const f = fixture();
  f.deployment.spec.replicas = 2;
  assert.equal((await f.run()).ok, false);
  assert.equal(f.mirrors, 0);
  assert.deepEqual(f.writes, []);
});

test('refuses stale mounts, wrong Secret items and disabled projection before mirroring', async () => {
  for (const alter of [
    (spec) => (spec.containers[0].volumeMounts[0].subPath = 'image'),
    (spec) => (spec.volumes[0].secret.items[0].key = 'wrong'),
    (spec) => spec.containers[0].env.pop(),
  ]) {
    const f = fixture();
    alter(f.deployment.spec.template.spec);
    assert.equal((await f.run()).ok, false);
    assert.equal(f.mirrors, 0);
  }
});

test('delayed projection requires a matching ready standby without a second server revision', async () => {
  const f = fixture();
  let stale = 2;
  f.intercept = ({ path, perform }) => {
    const result = perform();
    if (path.includes('labelSelector=oya-warm') && stale > 0) {
      result.items[0].spec.containers[0].image = oldImage;
      stale--;
    }
    return result;
  };
  const wait = async (_, check) => {
    for (let i = 0; i < 3; i++) if (await check()) return;
    throw Error('timeout');
  };
  assert.equal((await f.run({ wait })).ok, true);
  assert.equal(stale, 0);
  assert.deepEqual(f.writes, [RUNTIME]);
});

test('a changed controller generation during the drain cancels the change before the Secret write', async () => {
  const f = fixture();
  f.intercept = ({ path, perform }) => {
    const result = perform();
    if (path === SERVER_PODS) f.deployment.metadata.generation++;
    return result;
  };
  assert.match((await f.run()).message, /Configuration changed/);
  assert.deepEqual(f.writes, []);
});

for (const cause of ['wrong image', 'wrong route', 'partial reserve', 'server not ready'])
  test('restores and verifies previous digest on ' + cause, async () => {
    const f = fixture();
    f.intercept = ({ path, method, perform }) => {
      const result = perform();
      if (f.writes.length === 1 && method === 'GET') {
        if (path.startsWith(PODS + '?')) {
          if (cause === 'wrong image') result.items[0].spec.containers[0].image = oldImage;
          if (cause === 'wrong route') result.items[0].spec.containers[0].env = [];
          if (cause === 'partial reserve') result.items = [];
        }
        if (path === DEPLOYMENT && cause === 'server not ready') result.status.availableReplicas = 0;
      }
      return result;
    };
    const result = await f.run();
    assert.equal(result.ok, false);
    assert.match(result.message, /Rollback verified/);
    assert.deepEqual(f.secret.data, secret().data);
    assert.deepEqual(f.writes, [RUNTIME, RUNTIME]);
  });

for (const when of ['before', 'after'])
  test('a concurrent edit ' + when + ' patch wins over release or recovery', async () => {
    const f = fixture();
    f.intercept = ({ method, path, perform }) => {
      if (
        (method === 'PATCH' && path === RUNTIME && when === 'before') ||
        (method === 'GET' && path === RUNTIME && when === 'after' && f.writes.length === 1)
      ) {
        f.secret.data.extra = encode('operator');
        f.secret.metadata.resourceVersion = '42';
      }
      return perform();
    };
    assert.match((await f.run()).message, /Configuration changed/);
    assert.equal(decode(f.secret.data.extra), 'operator');
    assert.equal(f.writes.length, 1);
  });

test('a failed rollback is reported without server output', async () => {
  const f = fixture();
  f.intercept = ({ method, path, perform }) => {
    if (path.includes('labelSelector=oya-warm') || (method === 'PATCH' && f.writes.length === 1))
      throw Error('hidden details');
    return perform();
  };
  const r = await f.run();
  assert.match(r.message, /Rollback unverified/);
  assert.doesNotMatch(r.message, /hidden/);
});

test('an unacknowledged Secret write never grants rollback authority', async () => {
  const f = fixture();
  f.intercept = ({ method, path, perform }) => {
    const result = perform();
    if (path === RUNTIME && (method === 'PATCH' || f.writes.length)) throw Error('hidden response');
    return result;
  };
  const r = await f.run();
  assert.equal(r.ok, false);
  assert.match(r.message, /Update unconfirmed/);
  assert.deepEqual(f.writes, [RUNTIME]);
});

test('a different server release cannot restart this pool', async () => {
  const f = fixture();
  f.deployment.spec.template.spec.containers[0].image = SOURCE + '-server:v1.2.4';
  const r = await f.run();
  assert.match(r.message, /Configuration changed/);
  assert.equal(f.mirrors, 0);
  assert.deepEqual(f.writes, []);
});

test('an unchanged Secret before a delayed commit cannot rule out that commit', async () => {
  const f = fixture();
  let commit;
  f.intercept = ({ method, path, perform }) => {
    if (method === 'PATCH' && path === RUNTIME) {
      commit = perform;
      throw Error('timeout');
    }
    return perform();
  };
  const result = await f.run();
  assert.match(result.message, /Update unconfirmed/);
  assert.equal(decode(f.secret.data[IMAGE]), oldImage);
  commit();
  assert.equal(decode(f.secret.data[IMAGE]), nextImage);
  assert.deepEqual(f.writes, [RUNTIME]);
});
for (const status of [409, 422])
  test('never reverts an operator who chose the same digest, HTTP ' + status, async () => {
    const f = fixture();
    f.intercept = ({ method, path, perform }) => {
      if (method === 'PATCH' && path === RUNTIME) {
        f.secret.data[IMAGE] = encode(nextImage);
        f.secret.metadata.resourceVersion = '10';
        throw Object.assign(Error(), { status });
      }
      return perform();
    };
    assert.match((await f.run()).message, /Configuration changed/);
    assert.equal(decode(f.secret.data[IMAGE]), nextImage);
    assert.deepEqual(f.writes, []);
  });

test('a create that outlives its cleanup read is reaped on a later run', async () => {
  const f = fixture();
  let delayed;
  f.intercept = ({ method, path, perform }) => {
    if (method === 'POST') {
      delayed = perform;
      throw Error('late');
    }
    if (path.startsWith(PODS + '/')) return null;
    return perform();
  };
  assert.equal((await f.run()).ok, false);
  delayed();
  f.pod.metadata.creationTimestamp = '2001-01-01T00:00:00Z';
  f.pod.status = { phase: 'Pending' };
  f.secret.data[IMAGE] = encode(nextImage);
  f.intercept = null;
  assert.equal((await f.run()).ok, true);
  assert.equal(f.pod, null);
});

for (const phase of ['Failed', 'Succeeded', 'Pending', 'Running', 'Unknown', undefined]) {
  test('controller drain checks a retained predecessor with phase ' + phase, async () => {
    const f = fixture();
    f.intercept = ({ path, perform }) => {
      const result = perform();
      if (path === SERVER_PODS) result.items.unshift({ metadata: {}, status: { phase } });
      return result;
    };
    const terminal = phase === 'Failed' || phase === 'Succeeded';
    assert.equal((await f.run()).ok, terminal);
    assert.deepEqual(f.writes, terminal ? [RUNTIME] : []);
  });
}
