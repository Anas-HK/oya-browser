/** Operator-only Daytona overflow. The first claim and its fallback share a single admitted reservation. */
import { control, hash, instanceId, projectId, live } from '../../modules/control/service.ts';
import * as keyConfig from '../../modules/config/service.ts';
import { HttpError } from '../../platform/errors.ts';
import { Status } from '../../platform/http-status.ts';
import { settings, workerSocket } from './config.ts';
import { specFor } from './launch.ts';
import { WORKERS } from './worker.ts';
import { claim, poolSize } from './workers/warm/index.ts';

/** Read the operator account directly, including for cleanup after a tenant changes its credentials. */
export function operatorDaytona() {
  const config = settings({ ...process.env, OYA_CLOUD_RUNTIME: 'daytona' });
  if (!config) throw new HttpError(Status.CONFLICT, 'Daytona fallback requires operator credentials and a snapshot.');
  return config;
}

/** An explicit runtime or customer account never opts in to sending that customer's work elsewhere. */
export function overflowFor(apiKey, config) {
  if (config.runtime !== 'k8s' || !poolSize(config) || process.env.OYA_K8S_WARM_FALLBACK !== 'daytona') return;
  const own = keyConfig.envFor(apiKey, {});
  if (own.OYA_CLOUD_RUNTIME || own.OYA_CLOUD_API_KEY) return;
  return { ...operatorDaytona(), workerWsUrl: workerSocket('daytona') };
}

/** A stale lease, concurrent cancellation or changed enrollment must prevent a second provider launch. */
function canTransfer(row, browser) {
  if (row?.project !== projectId(browser.apiKey) || row.state !== 'provisioning') return false;
  return (
    row.instance === instanceId &&
    row.leaseUntil > Date.now() &&
    row.enrollmentHash === hash(browser.enrollment) &&
    row.cleanup?.runtime === 'k8s' &&
    !row.cleanup.warmPod
  );
}

/** Change cleanup provenance before the provider call so a crash cannot send deletion to Kubernetes. */
async function transfer(browser) {
  const { browserId } = browser;
  await control().store.transact(async (tx) => {
    const row = await tx.get('session', browserId);
    if (!canTransfer(row, browser)) throw new HttpError(Status.CONFLICT, 'Browser reservation changed.');
    row.cleanup = { kind: 'sandbox', runtime: 'daytona', browserId, operatorAccount: true };
  });
  await control().assertProvisioning(browser.apiKey, browserId);
}

/** Only a definite empty pool reaches Daytona. A failed or ambiguous assignment propagates to cleanup. */
export async function provision(worker, launch, browser, fallback) {
  const spec = specFor(launch, browser);
  if (!fallback) return { worker, made: await observe(() => worker.create(launch, spec)) };
  const warm = await observe(() => claim(launch, spec));
  if (warm !== null) return { worker, made: warm };
  const cold = specFor(fallback, browser);
  await transfer(browser);
  return { worker: WORKERS.daytona, made: await observe(() => WORKERS.daytona.create(fallback, cold)) };
}

/** Look up the actual owner and account before choosing the provider for a stop. */
export async function cleanupFor(key, id) {
  const row = await control().store.get('session', id);
  if (row?.project === projectId(key) && row.cleanup?.kind === 'sandbox' && row.cleanup.browserId === id)
    return row.cleanup;
}

/** Fetch only this project's live routing descriptors for inventory after restart or reconfiguration. */
export async function overflowInventory(key) {
  const rows = await control().store.list('session', { project: projectId(key), states: live });
  return rows.filter(isOverflow).map((x) => x.id);
}

/** Only the operator-authored, matching cleanup record authorizes a second account lookup. */
function isOverflow({ id, cleanup }) {
  return (
    cleanup?.kind === 'sandbox' && cleanup.operatorAccount && cleanup.runtime === 'daytona' && id === cleanup.browserId
  );
}

/** Measure provider operations only. Validation and reservation changes are not infrastructure failures. */
async function observe(launch) {
  try {
    return await launch();
  } catch (error) {
    if (!['creation_cancelled', 'stale_worker'].includes(error?.code)) console.error('OYA_HOSTED_LAUNCH_FAILED');
    throw error;
  }
}
