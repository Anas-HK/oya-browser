/** Only a verified dedicated Service may host tickets. Rolling back changes issuance alone. */
import { isIPv4 } from 'node:net';
import { DEPLOYMENTS, DIRECT, INGRESS, LEGACY, NAMESPACE, ROOT, ROUTE } from './limits.mjs';

/** Require a single address to prevent partial migrations from passing an equality check. */
function address(resource) {
  const entries = resource.status?.loadBalancer?.ingress;
  if (entries?.length !== 1 || !isIPv4(entries[0].ip)) throw Error();
  return entries[0].ip;
}

/** A reused Service must still select just the original dedicated listener and retain peer addresses. */
export function addresses(ingress, service) {
  const shared = address(ingress);
  const worker = address(service);
  const { selector, loadBalancerIP, type, externalTrafficPolicy } = service.spec;
  if (shared === worker || worker !== loadBalancerIP || type !== 'LoadBalancer') throw Error();
  if (externalTrafficPolicy !== 'Local' || selector?.app !== 'worker-direct' || Object.keys(selector).length !== 1)
    throw Error();
  return { shared, worker };
}

/** Keep both endpoints private to the deployment process and reread them before promotion. */
export async function inventory(api) {
  return addresses(await api('GET', INGRESS), await api('GET', ROOT + '/services/worker-direct'));
}

/** Reject a partially rolled deployment or one still using the worker-only template. */
function ready(deployment, volume, name) {
  const { status, spec, metadata } = deployment;
  const matching = spec.template.spec.volumes?.some((v) => v.name === volume && v.configMap?.name === name);
  if (!matching || !spec.replicas || status.observedGeneration !== metadata.generation) throw Error();
  if ([status.replicas, status.updatedReplicas, status.availableReplicas].some((n) => n !== spec.replicas))
    throw Error();
}

/** Require a fresh listener rollout and the projected flag mount before switching on ticket issuance. */
export async function consumers(api) {
  const proxy = await api('GET', DEPLOYMENTS + '/worker-direct');
  const config = proxy.spec.template.spec.volumes?.find((v) => v.name === 'cdp-config')?.configMap?.name;
  if (!config?.startsWith('cdp-listener-')) throw Error();
  ready(proxy, 'cdp-config', config);
  const server = await api('GET', DEPLOYMENTS + '/server');
  ready(server, 'cdp-route', ROUTE);
  const container = server.spec.template.spec.containers.find((item) => item.name === 'server');
  const mount = container?.volumeMounts?.find((item) => item.name === 'cdp-route');
  if (!mount?.readOnly || mount.subPath || mount.subPathExpr || mount.mountPath !== '/var/run/oya/cdp') throw Error();
  if (!container.env?.some((item) => item.name === 'OYA_CDP_ROUTE_FILE' && item.value === mount.mountPath + '/route'))
    throw Error();
}

/** Create once, then compare-and-swap only this key. A concurrent operator's decision always wins. */
async function publish(api, current, route) {
  const path = ROOT + '/configmaps';
  const metadata = { name: ROUTE, namespace: NAMESPACE };
  if (!current) return api('POST', path, { apiVersion: 'v1', kind: 'ConfigMap', metadata, data: { route } });
  const { uid, resourceVersion } = current.metadata;
  if (!uid || !resourceVersion) throw Error();
  return api('PATCH', path + '/' + ROUTE, [
    { op: 'test', path: '/metadata/uid', value: uid },
    { op: 'test', path: '/metadata/resourceVersion', value: resourceVersion },
    { op: 'replace', path: '/data/route', value: route },
  ]);
}

/** A repeated activation still races rollback while probing DNS. A stale no-op must never report success. */
async function confirmSelection(api, previous) {
  const latest = await api('GET', ROOT + '/configmaps/' + ROUTE);
  if (
    !latest ||
    latest.metadata.uid !== previous.metadata.uid ||
    latest.metadata.resourceVersion !== previous.metadata.resourceVersion ||
    latest.data?.route !== DIRECT
  )
    throw Error();
}

/** Failure during staging never enables issuance. Recovery is independent of DNS and the listener. */
export async function change(api, route, verify) {
  if (![DIRECT, LEGACY].includes(route)) throw Error();
  const current = await api('GET', ROOT + '/configmaps/' + ROUTE, undefined, true);
  if (route === DIRECT) await verify();
  if (current?.data?.route === DIRECT && route === DIRECT) return confirmSelection(api, current);
  if ((current?.data?.route ?? LEGACY) === route) return;
  await publish(api, current, route);
}
