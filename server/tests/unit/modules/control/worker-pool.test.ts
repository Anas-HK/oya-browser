/** A retiring server must relinquish the standby pool while long-running assistant turns keep their leases. */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { ownDataDir, restoreEnv } from '../../support/data-dir.ts';
import { fakeCli } from '../../support/fake-cli.ts';

ownDataDir('oya-pool-drain-');
const { startWorkers, stopWorkers, stopPool } = await import('../../../../src/modules/control/worker.ts');
const { flags } = await import('../../../../src/modules/control/worker/state.ts');
const { TICK_INTERVAL_MS, MAINTENANCE_INTERVAL_MS } =
  await import('../../../../src/modules/control/worker/constants.ts');
const cli = fakeCli('kubectl', "fail('(Forbidden) private diagnostic');");

it('waits for both pending passes, stops refill and sweep, and keeps renewing leases during assistant drain', async (t) => {
  const settings = {
    OYA_CLOUD_IMAGE: 'fixture:test',
    OYA_PUBLIC_WS_URL: 'wss://example.invalid/ws',
    OYA_K8S_WARM_POOL_SIZE: '1',
  };
  const saved = Object.entries(settings).map(([key]) => [key, process.env[key]] as const);
  Object.assign(process.env, settings);
  t.mock.timers.enable({ apis: ['setInterval'] });
  const warnings = t.mock.method(console, 'warn', () => {});
  try {
    const started = startWorkers();
    const drain = stopPool();
    await Promise.all([started, drain]);
    assert.equal(cli.calls().length, 2);
    assert.equal(warnings.mock.callCount(), 2);
    for (const call of warnings.mock.calls)
      assert.deepEqual(call.arguments, ['[sandbox] Kubernetes worker maintenance failed']);
    t.mock.timers.tick(TICK_INTERVAL_MS);
    assert.equal(flags.heartbeating, true);
    t.mock.timers.tick(MAINTENANCE_INTERVAL_MS);
    await stopPool();
    assert.equal(cli.calls().length, 2);
  } finally {
    await stopWorkers();
    for (const [key, value] of saved) restoreEnv(key, value);
  }
});
