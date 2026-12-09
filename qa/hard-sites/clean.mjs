/**
 * The clean harness: the real app, spawned directly (no Playwright, so no test
 * debugger on its tabs), connected to a real local server and driven the way
 * production drives it: commands over the server's API. What a detector sees
 * here is what it sees in a customer's hands.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startServer, stopServer, rest, waitUntil, PORT, KEY } from './stack.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const browserDir = process.env.OYA_BROWSER_DIR || join(here, '../../browser');

/** Starts the server, makes a persona on `platform`, and launches the app as it. */
export async function startClean(platform) {
  const server = await startServer(await mkdtemp(join(tmpdir(), 'oya-clean-data-')));
  const persona = await rest('/personas', { method: 'POST', body: { name: `qa-${platform}`, prefs: { platform } } });
  if (!persona.id) throw new Error('persona not created: ' + JSON.stringify(persona));
  const userData = await mkdtemp(join(tmpdir(), 'oya-clean-app-'));
  const electron = createRequire(join(browserDir, 'package.json'))('electron');
  const env = { ...process.env, OYA_USER_DATA_DIR: userData, OYA_SERVER_URL: `ws://127.0.0.1:${PORT}/ws`, OYA_API_KEY: KEY, OYA_AUTO_CONNECT: 'true', OYA_PERSONA: persona.id };
  const app = spawn(electron, [browserDir], { cwd: browserDir, env, stdio: 'ignore' });
  let browserId;
  await waitUntil(async () => (browserId = [].concat(await rest('/browsers')).find((b) => b?.id)?.id), 'the app to connect', 60000);
  await new Promise((r) => setTimeout(r, 3000));
  return { server, app, browserId, persona };
}

/** Sends one command to the browser, as an agent's would be. */
export const command = (browserId, action, params = {}) =>
  rest(`/browsers/${browserId}/command`, { method: 'POST', body: { action, params } });

/** The page as the agent reads it: its text, by the product's own page reader (scripts cannot be run through the API, by design). */
export async function pageText(browserId) {
  const r = await command(browserId, 'read_page', {});
  if (!r?.ok) throw new Error(r?.error || 'read_page failed');
  const d = r.data || {};
  return String(d.markdown || d.text || d.content || d.page || JSON.stringify(d));
}

/** Saves a screenshot of the page. */
export async function screenshot(browserId, file) {
  const r = await command(browserId, 'screenshot');
  const b64 = r?.data?.image || r?.data?.screenshot || r?.data;
  if (typeof b64 !== 'string') return;
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, Buffer.from(b64.replace(/^data:image\/\w+;base64,/, ''), 'base64'));
}

/** Stops the app and the server. */
export async function stopClean({ app, server }) {
  app.kill('SIGTERM');
  await stopServer(server);
}
