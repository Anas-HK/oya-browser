/** Reconcile unique slots through a versioned ConfigMap shared by all replicas. */
import { currentImage } from './image.ts';
import { remember } from './candidates.ts';
import { randomUUID } from 'node:crypto';
import { POOL, BATCH, SESSION_BATCH, RESERVE_MS } from './constants.ts';
import { standby, reusable } from './worker.ts';
import * as kube from './repository.ts';

/** Only the persisted browser identifier links a pod to a control session. */
const browserId = (pod) => pod.metadata.annotations?.['oya-browser-id'];

/** Batch durable session lookups. Never infer that a failed store read means the session is gone. */
async function orphaned(pods, service) {
  const queries = pods.map((p) => ({ kind: 'session', id: browserId(p) }));
  const rows = await service.store.load(queries);
  const held = rows.flat().filter((row) => !['stopped', 'failed'].includes(row.body.state));
  const active = new Set(held.map((r) => r.id));
  return pods.filter((p) => !active.has(browserId(p)) || ['Failed', 'Succeeded'].includes(p.status?.phase));
}

/** A separate slow pass recovers abandoned claims after crashes, including when draining to zero. */
export async function sweepClaims(config, service) {
  const pods = await kube.workers(config, POOL + '=claimed');
  const owned = pods.filter(
    (p) => p.metadata.labels[POOL] === 'claimed' && !p.metadata.deletionTimestamp && browserId(p),
  );
  for (let i = 0; i < owned.length; i += SESSION_BATCH) {
    const remove = await orphaned(owned.slice(i, i + SESSION_BATCH), service);
    await runBounded(remove.map((p) => () => kube.remove(config, p)));
  }
}

/** Before deleting idle capacity, atomically exclude any concurrent claimant. */
async function retire(config, pod, names) {
  const { name, labels, deletionTimestamp } = pod.metadata;
  if (deletionTimestamp || names.includes(name)) return;
  if (labels[POOL] === 'idle' && !(await kube.change(config, pod, { [POOL]: 'draining' }))) return;
  if (['idle', 'draining'].includes(labels[POOL])) await kube.remove(config, pod);
}

/** Keep missing slots only while a winning replica can still be submitting their pods. */
function retained(prior, pending, pods, config) {
  const known = new Map<string, any>(pods.map((p) => [p.metadata.name, p]));
  return prior
    .filter((name) => {
      const pod = known.get(name);
      return pod ? reusable(pod, config) : pending[name] > Date.now();
    })
    .slice(0, config.warmSize);
}

/** Account for every draining or obsolete pod until Kubernetes confirms it has disappeared. */
function replacements(config, pods, kept) {
  const retiring = pods.filter((p) => !kept.includes(p.metadata.name)).length;
  const length = Math.min(Math.max(0, config.warmSize - kept.length - retiring), BATCH);
  return Array.from({ length }, () => POOL + '-' + randomUUID());
}

/** Each newly reserved slot has a fresh name, even after deletion or an interrupted fill. */
function plan(map, pods, config) {
  const prior: string[] = JSON.parse(map?.data?.slots ?? '[]');
  const pending = JSON.parse(map?.data?.pending ?? '{}');
  const kept = retained(prior, pending, pods, config);
  const added = replacements(config, pods, kept);
  const names = [...kept, ...added];
  const object = slotMap(map, names, added, pending, pods);
  const changed = object.data.slots !== JSON.stringify(prior) || object.data.pending !== JSON.stringify(pending);
  return { names, added, changed, object };
}

/** Once a pod exists, remove its creation deadline so the next claim frees capacity immediately. */
function slotMap(map, names, added, pending, pods) {
  const known = new Set(pods.map((p) => p.metadata.name));
  const missing = names.filter((n) => !known.has(n));
  const deadlines = missing.map((n) => [n, added.includes(n) ? Date.now() + RESERVE_MS : pending[n]]);
  const data = { slots: JSON.stringify(names), pending: JSON.stringify(Object.fromEntries(deadlines)) };
  const metadata = { name: POOL, resourceVersion: map?.metadata.resourceVersion };
  return { apiVersion: 'v1', kind: 'ConfigMap', metadata, data };
}

/** A newer replica may have reserved and created a pod between our two reads. Recheck before retiring it. */
function reserve(config, map, pods, next) {
  const retiring = pods.some((p) => !next.names.includes(p.metadata.name) && !p.metadata.deletionTimestamp);
  return (next.changed || retiring) && kube.writeSlots(config, next.object, !!map);
}

/** Replenish only standby capacity. Active workers never enter this fast loop. */
export async function reconcile(initial) {
  const map = await kube.slots(initial);
  const config = initial.warmSize ? await currentImage(initial) : initial;
  const pods = await kube.workers(config, POOL + ' in (idle,draining)');
  const next = plan(map, pods, config);
  const reserved = await reserve(config, map, pods, next);
  if (reserved === null) return;
  remember(config, pods, next.names);
  await applySlots(config, pods, next, reserved);
}

/** Create only after a successful reservation, and reap obsolete slots without blocking unrelated work. */
async function applySlots(config, pods, next, reserved) {
  const create = next.added.map((n) => () => kube.write(config, standby(config, n)));
  const clean = pods.map((p) => () => retire(config, p, next.names));
  await runBounded([...create, ...clean]);
  if (next.added.length) await confirm(config, reserved, next);
}

/** A worker may be claimed before the next list. Mark successful creates now so it refills at once. */
async function confirm(config, reserved, next) {
  const pending = JSON.parse(next.object.data.pending);
  for (const name of next.added) delete pending[name];
  next.object.data.pending = JSON.stringify(pending);
  next.object.metadata.resourceVersion = reserved.metadata.resourceVersion;
  await kube.writeSlots(config, next.object, true);
}

/** A failed operation cannot prevent independent cleanup or detach work from shutdown. */
async function runBounded(tasks) {
  let failed = false;
  for (let i = 0; i < tasks.length; i += BATCH) {
    const results = await Promise.allSettled(tasks.slice(i, i + BATCH).map((task) => task()));
    if (results.some((r) => r.status === 'rejected')) failed = true;
  }
  if (failed) throw Error('Incomplete worker pool reconciliation');
}
