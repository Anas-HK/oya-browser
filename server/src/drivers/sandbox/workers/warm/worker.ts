/** Create credential-free standby pods and classify readiness independently of customer inventory. */
import { matchesCallback } from '../callback.ts';
import { podSpec } from '../pod.ts';
import { SECONDS_PER_MINUTE, SANDBOX_TTL_GRACE_MINUTES } from '../../../constants.ts';
import { POOL, IDLE_SECONDS, SECOND_MS, BOOT_SECONDS, PROBE_SECONDS } from './constants.ts';

/** The downward API ties the local rendezvous to this particular Kubernetes object. */
const identity = { name: 'OYA_WARM_UID', valueFrom: { fieldRef: { fieldPath: 'metadata.uid' } } };
/** Probe the socket by name. A startup probe stops after the socket is ready. */
const probe = { exec: { command: ['test', '-S', '/tmp/oya-warm/claim.sock'] }, periodSeconds: PROBE_SECONDS };

/** Reuse the regular pod security boundary but never load the launch Secret in an idle process. */
export function standby(config, name) {
  const lifetimeMinutes = config.ttlMinutes + SANDBOX_TTL_GRACE_MINUTES;
  const spec = podSpec(config, { lifetimeMinutes, name });
  spec.activeDeadlineSeconds += IDLE_SECONDS;
  const metadata = { name, labels: { 'oya-browser': 'true', [POOL]: 'idle' } };
  const browser = idleContainer(spec.containers[0]);
  return { apiVersion: 'v1', kind: 'Pod', metadata, spec: { ...spec, containers: [browser] } };
}

/** Keep the operator callback alongside the UID without loading any customer credentials. */
function idleContainer(container) {
  delete container.envFrom;
  return {
    ...container,
    env: [identity, ...(container.env ?? [])],
    startupProbe: { ...probe, failureThreshold: BOOT_SECONDS / PROBE_SECONDS },
  };
}

/** Elapsed age includes scheduling so an unschedulable pod cannot occupy a slot forever. */
function age(pod) {
  return (Date.now() - Date.parse(pod.metadata.creationTimestamp)) / SECOND_MS;
}

/** Kubernetes Ready means Electron reached the waiting point, not just that the container started. */
export function ready(pod) {
  return (
    pod.status?.phase === 'Running' && pod.status.conditions?.some((c) => c.type === 'Ready' && c.status === 'True')
  );
}

/** Match the operator's image, deployment lifetime and unowned state before adoption or delivery. */
export function reusable(pod, config) {
  const { metadata, spec, status } = pod;
  if (metadata.deletionTimestamp || metadata.labels[POOL] !== 'idle' || metadata.labels['oya-owner']) return false;
  if (spec.containers.length !== 1 || spec.containers[0].image !== config.image) return false;
  if (!matchesCallback(spec, config)) return false;
  if (spec.activeDeadlineSeconds !== standby(config, metadata.name).spec.activeDeadlineSeconds) return false;
  if (['Succeeded', 'Failed'].includes(status?.phase)) return false;
  return age(pod) < (ready(pod) ? IDLE_SECONDS : BOOT_SECONDS);
}

/** Kubernetes counts the absolute deadline from pod start, not the instant of assignment. */
export function claimedDeadline(pod, spec) {
  const elapsed = Math.ceil((Date.now() - Date.parse(pod.status.startTime)) / SECOND_MS);
  return Math.min(pod.spec.activeDeadlineSeconds, Math.max(0, elapsed) + spec.lifetimeMinutes * SECONDS_PER_MINUTE);
}
