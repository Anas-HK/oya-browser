/** Kubernetes operations for the pool. Every destructive transition is fenced by object version. */
import { kubectl, withPrivateFile } from '../../../../modules/control/managed.ts';
import { POOL, DELIVERY } from './constants.ts';

/** List only objects allocated by the pool in the dedicated operator namespace. */
export async function workers(config, selector = POOL) {
  const out = await kubectl(['get', 'pods', '-n', config.namespace, '-l', selector, '-o', 'json']);
  return JSON.parse(out).items.filter((p) => p.metadata.name.startsWith(POOL + '-') && p.metadata.labels?.[POOL]);
}

/** The versioned list of slot names bounds concurrent fills across control replicas. */
export async function slots(config) {
  const result = await kubectl(['get', 'configmap', POOL, '-n', config.namespace, '--ignore-not-found', '-o', 'json']);
  return result ? JSON.parse(result) : null;
}

/** Only the winner of create/replace may start fresh pods. */
export async function write(config, object, replace = false) {
  const args = [replace ? 'replace' : 'create', '-n', config.namespace, '-f', '-', '-o', 'json'];
  return JSON.parse(await kubectl(args, JSON.stringify(object)));
}

/** Only a confirmed competing slot reservation may discard a plan. Keep pod and unknown failures visible. */
export async function writeSlots(config, map, replace: boolean) {
  try {
    return await write(config, map, replace);
  } catch (error) {
    const reason = replace ? '(Conflict)' : '(AlreadyExists)';
    if (error.stderr?.trimStart().startsWith(`Error from server ${reason}:`)) return null;
    throw error;
  }
}

/** A stale list cannot win against another claim or a drain. Unknown failures are never retried. */
export async function change(config, pod, labels, annotations = undefined, activeDeadlineSeconds = undefined) {
  const { uid, resourceVersion } = pod.metadata;
  const patch = { metadata: { uid, resourceVersion, labels, annotations }, spec: { activeDeadlineSeconds } };
  return await patchPod(config, pod.metadata.name, patch);
}

/** Only confirmed version conflicts are safe to retry. */
async function patchPod(config, name, patch) {
  const args = ['patch', 'pod', name, '-n', config.namespace, '--type=merge', '-o', 'json'];
  try {
    // On Linux a Node child receives a socket, which kubectl cannot reopen as /dev/stdin.
    const output = await withPrivateFile(JSON.stringify(patch), (path) => kubectl([...args, '--patch-file', path]));
    return JSON.parse(output);
  } catch (error) {
    if (/\(Conflict\)|\(NotFound\)/.test(error.stderr)) return null;
    throw error;
  }
}

/** Pod names are random and never reallocated. Claiming clears the idle label before any delivery. */
export async function remove(config, pod) {
  await kubectl(['delete', 'pod', pod.metadata.name, '-n', config.namespace, '--ignore-not-found', '--wait=false']);
}

/** The only path carrying credentials is stdin. Neither CLI errors nor worker output can reach customers. */
export async function deliver(config, pod, env) {
  const { name, uid } = pod.metadata;
  const args = ['exec', '-i', '-n', config.namespace, name, '-c', 'browser', '--', 'node', '-e', DELIVERY, uid];
  const result = await kubectl(args, JSON.stringify({ uid, env }));
  if (result !== 'accepted') throw Error('Worker did not acknowledge assignment');
}
