/**
 * Area K: what a governed browser may reach. The desktop is launched with an
 * allow-list, and the pages it may and may not load are checked for real, plus
 * the humanHosts rule that only opens while a person holds control.
 */
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from '../../ui/node_modules/playwright/index.mjs';

const SERVER = process.env.QA_HTTP || 'http://127.0.0.1:3200';
const KEY = process.env.QA_KEY || 'qa-key';
const results = [];

/** Records one check. */
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`);
};
/** Runs a check, catching anything it throws. */
const step = async (id, name, fn) => {
  try {
    const [ok, detail] = await fn();
    check(`${id} ${name}`, ok, detail);
  } catch (e) {
    check(`${id} ${name}`, false, `threw: ${String(e.message).slice(0, 200)}`);
  }
};
/** Calls the QA server API. */
const api = async (path, init = {}) => {
  const res = await fetch(`${SERVER}/api${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...init.headers },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
/** Sends one browser command. */
const cmd = (id, action, params = {}) =>
  api(`/browsers/${id}/command`, { method: 'POST', body: JSON.stringify({ action, params }) });

// Two hosts that resolve to the same server: one allowed, one not.
const server = createServer((req, res) => {
  res.end(`<!doctype html><title>${req.headers.host}</title><h1>served to ${req.headers.host}</h1>`);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;
const ALLOWED = `http://allowed.localtest.me:${PORT}/`;
const BLOCKED = `http://blocked.localtest.me:${PORT}/`;
const HUMAN = `http://human.localtest.me:${PORT}/`;

const userData = await mkdtemp(join(tmpdir(), 'oya-qa-gov-'));
const app = await electron.launch({
  executablePath: createRequire(new URL('../../browser/package.json', import.meta.url))('electron'),
  args: [fileURLToPath(new URL('../../browser/main.js', import.meta.url))],
  cwd: fileURLToPath(new URL('../../browser/', import.meta.url)),
  env: {
    ...process.env,
    OYA_USER_DATA_DIR: userData,
    OYA_API_KEY: KEY,
    OYA_AUTO_CONNECT: 'true',
    OYA_SERVER_URL: `${SERVER.replace(/^http/, 'ws')}/ws`,
    OYA_REMOTE_DEBUGGING_PORT: '0',
    OYA_GOVERNANCE: JSON.stringify({
      policies: [{ allowedHosts: ['allowed.localtest.me', 'human.localtest.me'], humanHosts: ['human.localtest.me'] }],
    }),
  },
});
const page = await app.firstWindow();
await page.waitForLoadState('domcontentloaded');
let id = null;
for (let i = 0; i < 30 && !id; i++) {
  const { body } = await api('/browsers');
  id = (body || []).find((b) => b.id)?.id || null;
  if (!id) await new Promise((r) => setTimeout(r, 1000));
}

/** What the page says it is, after a navigation attempt. */
const pageText = async () => {
  const { body } = await cmd(id, 'analyze');
  return JSON.stringify(body?.data || '');
};

try {
  check('K0 a governed browser connects', !!id, id || 'none');

  await step('K1', 'the allow-list lets an allowed host through', async () => {
    await cmd(id, 'navigate', { url: ALLOWED });
    await new Promise((r) => setTimeout(r, 1500));
    const text = await pageText();
    return [/allowed\.localtest\.me/.test(text), text.slice(0, 120)];
  });

  await step('K2', 'a host off the list never loads', async () => {
    const nav = await cmd(id, 'navigate', { url: BLOCKED });
    await new Promise((r) => setTimeout(r, 1500));
    const text = await pageText();
    const served = /served to blocked\.localtest\.me/.test(text);
    return [!served, `navigate ok=${nav.body?.ok}, page served: ${served}`];
  });

  await step('K3', 'a humanHosts rule stays shut while the agent has control', async () => {
    await cmd(id, 'navigate', { url: HUMAN });
    await new Promise((r) => setTimeout(r, 1500));
    const text = await pageText();
    const served = /served to human\.localtest\.me/.test(text);
    return [!served, `page served under agent control: ${served}`];
  });

  await step('K4', 'the same host opens once a person takes control', async () => {
    await page.locator('#control-action').click();
    await page.waitForTimeout(3000);
    const label = (await page.locator('#control-label').innerText().catch(() => '')).trim();
    await page.evaluate((url) => oyaBrowser.navigate(url), HUMAN);
    await page.waitForTimeout(2500);
    const title = await page.locator('#url-bar').inputValue().catch(() => '');
    return [/human\.localtest\.me/.test(title), `control "${label}", address bar "${title}"`];
  });
} catch (e) {
  check('harness', false, e.message);
} finally {
  await app.close().catch(() => {});
  server.close();
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
