/** A short list of hints from the last fill. Only Kubernetes can authorize a claim. */
import { ready, reusable } from './worker.ts';

/** One operator namespace per process. Never store customer identity or credentials here. */
let hints = { namespace: '', pods: [] };

/** Keep only ready slots. A stale hint must pass the same UID and version check as a live discovery. */
export function remember(config, pods, names) {
  const waiting = pods.filter((p) => names.includes(p.metadata.name) && ready(p) && reusable(p, config));
  hints = { namespace: config.namespace, pods: waiting };
}

/** Pop locally so concurrent launches on this replica can try distinct slots first. */
export function candidate(config) {
  if (hints.namespace !== config.namespace) return null;
  while (hints.pods.length) {
    const pod = hints.pods.shift();
    if (reusable(pod, config)) return pod;
  }
  return null;
}
