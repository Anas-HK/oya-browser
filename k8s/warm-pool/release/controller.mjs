/** A Deployment can be available while an old pod still maintains the pool. Check both before rotation. */
import { IMAGE, SERVER_PODS, SOURCE } from './limits.mjs';
import { ready } from '../../../server/src/drivers/sandbox/workers/warm/worker.ts';

const RUNTIME_SECRET = 'oya-worker-runtime';
const MOUNT = '/var/run/oya/worker';

/** Verify the read-only directory mount. A subPath bind mount never picks up later Secret changes. */
function projectsImage(spec, server) {
  const mount = server.volumeMounts?.find((m) => m.mountPath === MOUNT);
  if (!mount?.readOnly || mount.subPath || mount.subPathExpr) return false;
  const secret = spec.volumes?.find((v) => v.name === mount.name)?.secret;
  const items = secret?.items ?? [];
  return (
    secret?.secretName === RUNTIME_SECRET && items.length === 1 && items[0].key === IMAGE && items[0].path === 'image'
  );
}

/** Reject a stale server build or a configuration that could leave it using only the startup value. */
export function consumesImage(spec, tag) {
  const server = spec.containers.find((c) => c.name === 'server');
  if (server?.image !== SOURCE + '-server:' + tag) return false;
  const field = (key) => server.env?.find((e) => e.name === key);
  const source = field(IMAGE)?.valueFrom?.secretKeyRef;
  return (
    source?.name === RUNTIME_SECRET &&
    source.key === IMAGE &&
    field('OYA_K8S_PROJECTED_IMAGE')?.value === '1' &&
    projectsImage(spec, server)
  );
}

/** Projections can arrive at different times on different nodes. A single active controller owns each change. */
export async function settled(api, deployment, tag) {
  const status = deployment.status;
  if (
    status?.observedGeneration !== deployment.metadata.generation ||
    status.updatedReplicas !== 1 ||
    status.availableReplicas !== 1 ||
    status.replicas !== 1 ||
    status.terminatingReplicas
  )
    return false;
  const { items } = await api('GET', SERVER_PODS);
  const active = items.filter((p) => !['Failed', 'Succeeded'].includes(p.status?.phase));
  const [pod] = active;
  return active.length === 1 && !pod.metadata.deletionTimestamp && ready(pod) && consumesImage(pod.spec, tag);
}
