/** Boot the real entry point with only a scratch environment and a loopback listener. */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Bound startup even if an unrelated worker cannot finish. */
const BOOT_TIMEOUT_MS = 30_000;

/** Keep the child isolated from developer settings and real services. */
function environment() {
  const dir = process.env.OYA_TEST_SCRATCH;
  assert.ok(dir);
  const file = join(dir, 'settings.env');
  writeFileSync(file, 'OYA_CORS_ORIGINS=https://client.example\nOYA_LIMIT_AGENT_CHALLENGES_PER_MIN=1\n');
  return { DOTENV_CONFIG_PATH: file, OYA_DATA_DIR: dir, OYA_TEST_SCRATCH: dir, PORT: '0' };
}

/** Bind only loopback and capture the allocated port without changing the production entry point. */
const probe = `
  import { Server } from 'node:http';
  import { once } from 'node:events';
  import assert from 'node:assert/strict';
  import { Status } from './src/platform/http-status.ts';
  const listen = Server.prototype.listen;
  let ready;
  Server.prototype.listen = function(port, callback) {
    ready = once(this, 'listening').then(() => 'http://127.0.0.1:' + this.address().port);
    return listen.call(this, port, '127.0.0.1', callback);
  };
  try {
    await import('./src/index.ts');
    const base = await ready;
    const origin = 'https://client.example';
    for (const path of ['/api/health', '/health']) {
      const response = await fetch(base + path);
      assert.equal(response.status, Status.OK);
      assert.deepEqual(Object.keys(await response.json()).sort(), ['browsers', 'status', 'uptime']);
    }
    const challenge = () => fetch(base + '/api/auth/agent/challenge', { headers: { origin } });
    const first = await challenge();
    assert.equal(first.headers.get('access-control-allow-origin'), origin);
    assert.equal(first.status, Status.OK);
    const second = await challenge();
    assert.equal(second.status, Status.TOO_MANY_REQUESTS);
    assert.ok(Number(second.headers.get('retry-after')) > 0);
    process.exit(0);
  } catch (error) { console.error(error); process.exit(1); }
`;

it('loads the operator origin list and challenge rate before any routes initialize', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', probe], {
    env: environment(),
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    encoding: 'utf8',
    timeout: BOOT_TIMEOUT_MS,
    killSignal: 'SIGKILL',
  });
  assert.equal(result.status, 0, result.stderr);
});
