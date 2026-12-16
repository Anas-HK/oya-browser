/** A disposable standby checks the new image without joining the pool. The controller owns real workers. */
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { standby, ready } from '../../../server/src/drivers/sandbox/workers/warm/worker.ts';
import { POOL, MAX_SIZE } from '../../../server/src/drivers/sandbox/workers/warm/constants.ts';
import { checkCallback, matchesCallback } from '../../../server/src/drivers/sandbox/workers/callback.ts';
import { IMAGE, WORKERS, PODS, PROBE_SECONDS, SECOND, POLL_MS } from './limits.mjs';

/** Decode only the operator fields this deployment needs. A missing pool remains opt-in. */
export function settings(secret) {
  const read = (key) =>
    secret.data[key] === undefined ? undefined : Buffer.from(secret.data[key], 'base64').toString();
  const runtime = read('OYA_CLOUD_RUNTIME');
  const size = read('OYA_K8S_WARM_POOL_SIZE') ?? '0';
  if (runtime !== 'k8s' || size === '0') return null;
  if (!/^[1-9]\d*$/.test(size) || Number(size) > MAX_SIZE || read('OYA_K8S_NAMESPACE') !== WORKERS) throw Error();
  const config = { image: read(IMAGE), workerRouteSecret: read('OYA_K8S_WORKER_ROUTE_SECRET'), count: Number(size) };
  checkCallback(config);
  return config;
}

/** Deadline includes API and scheduling time. Every Kubernetes request has its own timeout too. */
export async function until(milliseconds, check) {
  const end = performance.now() + milliseconds;
  while (performance.now() < end) {
    if (await check()) return;
    await sleep(POLL_MS);
  }
  throw Error();
}

/** Check the live endpoint's certificate without enrolling a browser or sending any credentials. */
const privateCheck = `
  require('node:fs').accessSync('/tmp/oya-warm/claim.sock');
  const {hostname,port}=new URL(process.env.OYA_WORKER_WS_URL);
  const socket=require('node:tls').connect({
    host:process.env.OYA_WORKER_SERVICE_IP, servername:hostname, port:port||443, rejectUnauthorized:true
  },()=>socket.end());
  socket.setTimeout(3000,()=>process.exit(1));
  socket.on('error',()=>process.exit(1));
`;

/** Reuse the application pod factory. A private probe has no pool label, owner, launch Secret or API token. */
export function isolated(config) {
  const id = randomUUID();
  const name = 'release-check-' + id;
  const pod = standby({ ...config, ttlMinutes: 0 }, name);
  pod.metadata = { name, labels: { 'oya-release-check': id } };
  pod.spec.activeDeadlineSeconds = PROBE_SECONDS;
  const probe = pod.spec.containers[0].startupProbe;
  if (config.workerRouteSecret)
    Object.assign(probe, { exec: { command: ['node', '-e', privateCheck] }, timeoutSeconds: 5 });
  return pod;
}

/** Kubernetes pins the manifest through spec.image. An older index can report its Linux child in status. */
function matches(pod, config) {
  const { metadata, spec } = pod;
  return (
    !metadata.deletionTimestamp &&
    !metadata.labels['oya-owner'] &&
    spec.automountServiceAccountToken === false &&
    spec.containers.length === 1 &&
    spec.containers[0].image === config.image &&
    matchesCallback(spec, config) &&
    ready(pod)
  );
}

/** Never delete a different pod after a lost create response or name reuse. */
function owns(pod, id) {
  const labels = pod.metadata.labels;
  return (
    labels?.['oya-release-check'] === id &&
    ![POOL, 'oya-owner', 'oya-browser-id'].some((key) => Object.hasOwn(labels, key)) &&
    !pod.metadata.annotations?.['oya-browser-id'] &&
    !pod.metadata.ownerReferences?.length
  );
}

/** Even if the create response is lost, use the unique label and a UID precondition to reclaim only our probe. */
async function remove(api, path, id, uid) {
  const live = await api('GET', path, undefined, true);
  if (!live) return;
  if (!owns(live, id) || !live.metadata.uid || !live.metadata.resourceVersion || (uid && live.metadata.uid !== uid))
    throw Error();
  await api(
    'DELETE',
    path,
    { preconditions: { uid: live.metadata.uid, resourceVersion: live.metadata.resourceVersion } },
    true,
  );
}

/** A create may commit after a lost reply and cleanup read, or a cancelled runner may never reach finally. */
export async function reap(api, now = Date.now()) {
  const { items } = await api('GET', PODS + '?labelSelector=oya-release-check');
  for (const pod of items) {
    const { name, uid, labels, creationTimestamp, deletionTimestamp } = pod.metadata;
    const id = labels?.['oya-release-check'];
    if (!uid || deletionTimestamp || !/^[a-f0-9-]{36}$/.test(id) || name !== 'release-check-' + id) continue;
    if (!owns(pod, id) || !(now - Date.parse(creationTimestamp) > PROBE_SECONDS * SECOND)) continue;
    await remove(api, PODS + '/' + name, id, uid);
  }
}

/** No update until the engine's socket and optional private TLS endpoint have passed startup. */
export async function probe(api, config, wait) {
  const request = isolated(config);
  const id = request.metadata.labels['oya-release-check'];
  const path = PODS + '/' + request.metadata.name;
  let uid;
  try {
    uid = (await api('POST', PODS, request)).metadata.uid;
    await wait(PROBE_SECONDS * SECOND, async () => {
      const pod = await api('GET', path);
      if (!uid || pod.metadata.uid !== uid || !owns(pod, id) || ['Failed', 'Succeeded'].includes(pod.status?.phase))
        throw Error();
      return matches(pod, config);
    });
  } finally {
    await remove(api, path, id, uid);
  }
}

/** Ignore assigned browsers. The controller must retire stale standby workers and refill the requested capacity. */
export async function replenished(api, config) {
  const selector = encodeURIComponent(POOL + '=idle');
  const pods = await api('GET', PODS + '?labelSelector=' + selector);
  const live = pods.items.filter((p) => !p.metadata.deletionTimestamp);
  return live.length === config.count && live.every((p) => p.metadata.labels[POOL] === 'idle' && matches(p, config));
}
