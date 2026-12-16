/** Single-use Kubernetes workers. Only a confirmed miss permits the cold path. */
import { HttpError } from '../../../../platform/errors.ts';
import { Status } from '../../../../platform/http-status.ts';
import { checkCallback } from '../callback.ts';
import { currentImage } from './image.ts';
import { candidate } from './candidates.ts';
import { control } from '../../../../modules/control/service.ts';
import { PREFIX } from '../../names.ts';
import { POOL, MAX_SIZE } from './constants.ts';
import { ready, reusable, claimedDeadline } from './worker.ts';
import * as kube from './repository.ts';
export { currentImage } from './image.ts';
export { reconcile, sweepClaims } from './reconcile.ts';

/** Omitted leaves ordinary Kubernetes installations free of pool RBAC requirements. */
export function poolSettings(env) {
  const setting = env.OYA_K8S_WARM_POOL_SIZE;
  if (setting === undefined) return {};
  const projected = env.OYA_K8S_PROJECTED_IMAGE === '1' ? { readProjectedImage: kube.readProjectedImage } : {};
  return { warmSize: setting, ...projected };
}

/** Only launch and refill depend on a valid size. Lookup and removal must always work. */
export function poolSize(config) {
  checkCallback(config);
  return checkedSize(config.warmSize ?? 0);
}

/** Bound the operator's standby target before admitting an assignment or filling a slot. */
function checkedSize(setting) {
  const size = Number(setting);
  if (!/^\d+$/.test(setting) || !Number.isSafeInteger(size) || size > MAX_SIZE)
    throw new HttpError(
      Status.CONFLICT,
      'Invalid OYA_K8S_WARM_POOL_SIZE. Set a whole number from 0 to ' + MAX_SIZE + '.',
    );
  return size;
}

/** Ownership becomes durable in the same compare-and-swap that takes the pod out of circulation. */
function take(config, pod, spec) {
  const id = spec.labels['oya-browser-id'];
  const labels = { [POOL]: 'claimed', 'oya-owner': spec.labels['oya-owner'], 'oya-browser-id': id };
  return kube.change(config, pod, labels, spec.labels, claimedDeadline(pod, spec));
}

/** No application data is delivered until the reservation is still ours after the Kubernetes write. */
async function assign(config, pod, spec, service) {
  try {
    await service.assertProvisioning(spec.env.OYA_API_KEY, spec.env.OYA_BROWSER_ID);
    await kube.deliver(config, pod, spec.env);
    return { id: pod.metadata.uid, warmPod: pod.metadata.name };
  } catch (error) {
    await kube.remove(config, pod).catch(() => {});
    throw assignmentError(error);
  }
}

/** Retain a control-plane cancellation but never expose a provider's credential-bearing error. */
function assignmentError(error) {
  if (['creation_cancelled', 'stale_worker'].includes(error?.code)) return error;
  return Error('Worker assignment failed');
}

/** Losing a version race is a definite miss. A transport failure propagates without another launch. */
export async function claim(initial, spec, service = control()) {
  const config = await currentImage(initial);
  const hint = candidate(config);
  const chosen = hint && (await take(config, hint, spec));
  if (chosen) return assign(config, chosen, spec, service);
  return discover(config, spec, service);
}

/** Check current Kubernetes state before falling back, including after a stale hint. */
async function discover(config, spec, service) {
  const pods = await kube.workers(config, POOL + '=idle');
  for (const pod of pods) {
    if (!ready(pod) || !reusable(pod, config)) continue;
    const chosen = await take(config, pod, spec);
    if (chosen) return assign(config, chosen, spec, service);
  }
  return null;
}

/** The immutable pod name differs from the browser id. Look up the persisted claim even after drain. */
export async function findClaim(config, name) {
  if (!name.startsWith(PREFIX)) return null;
  const id = name.slice(PREFIX.length);
  if (!/^[\w-]+$/.test(id)) return null;
  const matches = await kube.workers(config, POOL + '=claimed,oya-browser-id=' + id);
  return unique(matches, id);
}

/** Do not guess ownership if cluster state is inconsistent. */
function unique(matches, id) {
  const claimed = matches.filter(
    (p) => p.metadata.labels[POOL] === 'claimed' && p.metadata.annotations?.['oya-browser-id'] === id,
  );
  if (claimed.length > 1) throw Error('Conflicting worker assignments');
  return claimed[0] ?? null;
}
