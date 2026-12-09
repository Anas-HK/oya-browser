/**
 * A real local stack: the server (hermetic: no .env, scratch data dir) and the
 * real desktop app connected to it. For end-to-end checks of what unit tests
 * cannot show: sync across reconnects, imports, control.
 */
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchApp } from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const serverDir = process.env.OYA_SERVER_DIR || join(here, '../../server');
export const KEY = 'e2e-key';
export const PORT = Number(process.env.OYA_E2E_PORT) || 3199;
export const BASE = `http://127.0.0.1:${PORT}`;

/** Names the server must not inherit, so it never reaches a live service. */
const BLANKED = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY', 'DAYTONA_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'DATABASE_URL'];

/** Starts the server on `dataDir` and resolves once /api/health answers. */
export async function startServer(dataDir) {
  const env = { ...process.env, PORT: String(PORT), OYA_DATA_DIR: dataDir, API_KEYS: KEY, OYA_PROFILE_SECRET: 'e'.repeat(64), DOTENV_CONFIG_PATH: join(tmpdir(), 'oya-no-env') };
  for (const name of BLANKED) delete env[name];
  const child = spawn('node', ['src/index.ts'], { cwd: serverDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = [];
  child.stdout.on('data', (d) => log.push(String(d)));
  child.stderr.on('data', (d) => log.push(String(d)));
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) return { child, log };
    if (child.exitCode !== null) throw new Error('server exited:\n' + log.join(''));
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('server never became healthy:\n' + log.join(''));
}

/** Stops the server and waits for it to be gone. */
export async function stopServer({ child }) {
  if (child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise((r) => child.once('exit', r));
}

/** Calls the server's REST API as the e2e key. */
export async function rest(path, { method = 'GET', body } = {}) {
  const res = await fetch(`${BASE}/api${path}`, { method, headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return res.json();
}

/** Whether a desktop is connected to the server. */
export const connected = async () => [].concat(await rest('/browsers')).some((b) => b?.id);

/** The server and the app, connected. */
export async function startStack() {
  const dataDir = await mkdtemp(join(tmpdir(), 'oya-e2e-data-'));
  const server = await startServer(dataDir);
  const desktop = await launchApp({ env: { OYA_SERVER_URL: `ws://127.0.0.1:${PORT}/ws`, OYA_API_KEY: KEY, OYA_AUTO_CONNECT: 'true' } });
  await waitUntil(async () => connected(), 'the desktop to connect');
  return { dataDir, server, ...desktop };
}

/** Polls `check` until it is truthy. */
export async function waitUntil(check, what, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await Promise.resolve(check()).catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`timed out waiting for ${what}`);
}
