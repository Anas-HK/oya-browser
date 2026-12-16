/** Verifies inherited product webhooks cannot make hermetic tests post to Slack. */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

it('removes an inherited product webhook before non-live tests run', () => {
  const preload = fileURLToPath(new URL('../../support/hermetic.js', import.meta.url));
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      preload,
      '--input-type=module',
      '-e',
      'process.stdout.write(String(process.env.SLACK_OPS_WEBHOOK_PRODUCT))',
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, OYA_TEST_LIVE: '', SLACK_OPS_WEBHOOK_PRODUCT: 'https://hooks.example.test/inherited' },
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'undefined');
});

it('hides the shell’s cluster from non-live tests: kubectl is a failing stub and no kubeconfig is inherited', () => {
  const preload = fileURLToPath(new URL('../../support/hermetic.js', import.meta.url));
  const probe =
    "const r=require('node:child_process').spawnSync('kubectl',['config','current-context'],{encoding:'utf8'});" +
    'process.stdout.write(JSON.stringify([r.status,r.stderr,process.env.KUBECONFIG,process.env.KUBERNETES_SERVICE_HOST,process.env.OYA_K8S_CONTEXT]))';
  const inherited = { KUBECONFIG: '/real/config', KUBERNETES_SERVICE_HOST: '10.0.0.1', OYA_K8S_CONTEXT: 'prod' };
  // A live database run sets OYA_TEST_LIVE; the cluster guard must hold through it.
  const env = { ...process.env, ...inherited, OYA_TEST_LIVE: '1', OYA_TEST_LIVE_K8S: '' };
  const result = spawnSync(process.execPath, ['--import', preload, '--input-type=commonjs', '-e', probe], {
    encoding: 'utf8',
    env,
  });
  const [status, stderr, kubeconfig, host, context] = JSON.parse(result.stdout);
  assert.equal(status, 1);
  assert.match(stderr, /not available in tests/);
  assert.match(kubeconfig, /oya-test-no-kubeconfig$/);
  assert.deepEqual(
    [host, context],
    [undefined, undefined].map(() => null),
  );
});
