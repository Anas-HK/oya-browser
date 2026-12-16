/**
 * The control plane's background work, run on timers in every replica.
 *
 * Each tick expires lapsed sessions, runs provider cleanup with backoff, meters
 * cost against budgets, starts queued browsers, delivers webhooks and Slack
 * alerts, and occasionally prunes old state. Separate timers renew this
 * replica's leases and re-check the credentials of everything attached to it,
 * so a slow cleanup never lets a lease lapse or a revoked key stay connected.
 * The steps live in worker/; this file runs them.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { reconcileWarmPool } from '../../drivers/sandbox.ts';
import { clusterOrigin } from './cluster.ts';
import { control } from './service.ts';
import { metrics } from '../../platform/metrics.ts';
import { exclusive, flags, recordError, workerHealth } from './worker/state.ts';
import { sweep } from './worker/sweep.ts';
import { runCleanup } from './worker/cleanup.ts';
import { meterRated } from './worker/metering.ts';
import { startProvisioning } from './worker/provision.ts';
import { deliver } from './worker/deliveries.ts';
import { startMaintenance, maintainControl } from './worker/maintenance.ts';
import { validateAttachments } from './worker/access.ts';
import { renewLeases } from './worker/leases.ts';
import { DRAIN_POLL_MS, MS_PER_SECOND, TICK_INTERVAL_MS, MAINTENANCE_INTERVAL_MS } from './worker/constants.ts';

export { workerHealth, deliver, maintainControl };

/** The worker's interval timers, while running. */
const timers = { pool: null, sweep: null, tick: null, access: null, lease: null };

/** One pass of the background work; overlapping calls return immediately. */
export async function tick(service = control()) {
  await exclusive('running', () =>
    runTick(service).catch((err) => {
      workerHealth.lastError = err.message;
    }),
  );
}

/** Independent single-flight tasks keep active session cleanup off the standby refill path. */
const passes = { fill: null, sweep: null };
/** Drop overlapping passes and report failures without including kubectl output or credentials. */
function runPool(task: 'fill' | 'sweep') {
  passes[task] ??= reconcileWarmPool(control(), task === 'sweep')
    .catch(() => console.warn('[sandbox] Kubernetes worker maintenance failed'))
    .finally(() => {
      passes[task] = null;
    });
}

/** The steps of one tick, in order. */
async function runTick(service) {
  const sessions = await sweepAndClean(service);
  await meterRated(service, sessions);
  startProvisioning(service);
  workerHealth.pendingWebhooks = await deliver(service);
  report(sessions);
  startMaintenance(service);
  workerHealth.lastSuccess = Date.now();
  workerHealth.lastError = null;
}

/** Expires lapsed sessions, runs the cleanup claimed along the way, and returns every live session. */
async function sweepAndClean(service) {
  const now = Date.now();
  // Lease renewal and human-control expiry for local sessions belong to renewLeases, which a slow cleanup cannot delay.
  const { jobs, sessions } = await service.store.transact((tx) => sweep(tx, now));
  await runCleanup(service, jobs, now);
  return sessions;
}

/** Publishes the outstanding cleanup, delivery and queue counts. */
function report(sessions) {
  const cleanup = sessions.filter((x) => x.state === 'cleanup_pending');
  workerHealth.pendingCleanup = cleanup.length;
  metrics.controlCleanup.set({}, cleanup.length);
  metrics.controlWebhooks.set({}, workerHealth.pendingWebhooks);
  metrics.controlQueue.set({}, sessions.filter((x) => x.state === 'queued').length);
  metrics.controlCleanupAge.set({}, Math.max(0, ...cleanup.map((x) => (Date.now() - x.updatedAt) / MS_PER_SECOND)));
}

/** An unref'd interval, so the timers never keep the process alive. */
function every(work) {
  const timer = setInterval(work, TICK_INTERVAL_MS);
  timer.unref();
  return timer;
}

/** Only configured installations need a background reconciliation timer. */
function startPool() {
  if (process.env.OYA_K8S_WARM_POOL_SIZE !== undefined) {
    timers.pool ||= every(() => runPool('fill'));
    timers.sweep ||= setInterval(() => runPool('sweep'), MAINTENANCE_INTERVAL_MS).unref();
    runPool('fill');
    runPool('sweep');
  }
}

/** Starts the tick, credential and lease timers; resolves once this replica is advertised. */
export function startWorkers() {
  clusterOrigin(); // fail fast on an unroutable cluster configuration
  timers.tick ||= every(() => void tick());
  timers.access ||= every(() => void validateAttachments().catch(() => {}));
  timers.lease ||= every(() => void renewLeases().catch(recordError));
  startPool();
  void tick();
  // Resolves once this replica is advertised and routable.
  return renewLeases().catch(recordError);
}

/** Relinquish standby capacity immediately while active turns still need their leases and browser sockets. */
export async function stopPool() {
  clearInterval(timers.pool);
  clearInterval(timers.sweep);
  timers.pool = timers.sweep = null;
  await Promise.all(Object.values(passes));
}

/** Stops the timers and waits for in-flight work to finish, for shutdown. */
export async function stopWorkers() {
  const pool = stopPool();
  for (const name of Object.keys(timers)) clearInterval(timers[name]);
  for (const name of Object.keys(timers)) timers[name] = null;
  while (flags.running || flags.validating || flags.heartbeating) await sleep(DRAIN_POLL_MS);
  await flags.provisioning;
  await flags.maintenance;
  await pool;
}
