/** Keep private callback destinations out of pod specs, including idle workers awaiting assignment. */
import { HttpError } from '../../../platform/errors.ts';
import { Status } from '../../../platform/http-status.ts';

const KEYS = ['OYA_WORKER_WS_URL', 'OYA_WORKER_SERVICE_IP'];
const VERSION = /^oya-route-[a-f0-9]{32}$/;

/** Reject arbitrary Secret references before creation or assignment. Cleanup must work during a bad rotation. */
export function checkCallback(config) {
  const name = config.workerRouteSecret;
  if (name === undefined) return;
  if (typeof name !== 'string' || !VERSION.test(name))
    throw new HttpError(Status.CONFLICT, 'Invalid OYA_K8S_WORKER_ROUTE_SECRET. Configure the worker route again.');
}

/** Only the dedicated destination Secret belongs in an idle worker, never the server runtime Secret. */
export function callbackEnv(config) {
  checkCallback(config);
  const name = config.workerRouteSecret;
  if (!name) return {};
  return { env: KEYS.map((key) => ({ name: key, valueFrom: { secretKeyRef: { name, key } } })) };
}

/** Check the immutable version again at claim time, including cached pods and rollback to a public route. */
export function matchesCallback(spec, config) {
  if (spec.hostAliases?.length || spec.containers[0].envFrom?.length) return false;
  const env = spec.containers[0].env ?? [];
  const refs = env.filter((entry) => KEYS.includes(entry.name));
  if (!config.workerRouteSecret) return !refs.length;
  return refs.length === KEYS.length && KEYS.every((key) => matches(refs, key, config.workerRouteSecret));
}

/** Reject duplicate, optional, inline or retargeted values before sending credentials. */
function matches(refs, key, name) {
  const entry = refs.find((item) => item.name === key);
  const ref = entry?.valueFrom?.secretKeyRef;
  return ref?.name === name && ref.key === key && !ref.optional && entry.value === undefined;
}
