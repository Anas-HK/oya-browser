/** Kubernetes operations for the pool. Every destructive transition is fenced by object version. */
import { readFile } from 'node:fs/promises';
import { kubectl, withPrivateFile } from '../../../../modules/control/managed.ts';
import { POOL, DELIVERY, IMAGE_FILE } from './constants.ts';
import { cluster } from './kube-config.ts';
import { exec, patch as patchDirect } from './kube-api.ts';

/** Open on each operation so a projected Secret update never requires restarting the server. */
export const readProjectedImage = () => readFile(IMAGE_FILE, 'utf8');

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

/** Only confirmed version conflicts are safe to retry. Direct when the cluster allows it: this runs on every claim. */
async function patchPod(config, name, patch) {
  const api = await cluster();
  return api ? patchDirect(api, config.namespace, name, patch) : patchWithKubectl(config, name, patch);
}

/** The same patch through the CLI, for a cluster only kubectl can reach. */
async function patchWithKubectl(config, name, patch) {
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
  const [command, payload] = [['node', '-e', DELIVERY, uid], JSON.stringify({ uid, env })];
  const api = await cluster();
  const result = api
    ? await exec(api, { namespace: config.namespace, pod: name, container: 'browser', command }, payload)
    : await kubectl(['exec', '-i', '-n', config.namespace, name, '-c', 'browser', '--', ...command], payload);
  if (result !== 'accepted') throw Error('Worker did not acknowledge assignment');
}
