/**
 * Area J: personas and the session that travels with them. A device that
 * never changes, stored credentials and factors, a pinned proxy, and the
 * headline claim: sign in once on one browser, start another, still signed in.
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
const OUT = process.env.QA_OUT || '/tmp';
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

// A site that sets a session cookie and a localStorage entry when you "sign in".
const site = createServer((req, res) => {
  if (req.url.startsWith('/signin')) {
    res.setHeader('Set-Cookie', 'qa_portal_session=signed-in-once; Path=/; Max-Age=86400');
    res.end(`<!doctype html><title>Signed in</title><h1>Signed in</h1>
      <script>localStorage.setItem('qa_portal_token', 'ls-token-42')</script>`);
    return;
  }
  res.end(`<!doctype html><title>Portal home</title><h1 id="who">checking</h1>
    <script>
      const cookie = document.cookie.includes('qa_portal_session');
      const token = localStorage.getItem('qa_portal_token');
      document.getElementById('who').textContent =
        cookie && token ? 'SIGNED IN with cookie and localStorage'
        : cookie ? 'SIGNED IN with cookie only'
        : token ? 'localStorage only'
        : 'SIGNED OUT';
    </script>`);
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const SITE = `http://127.0.0.1:${site.address().port}/`;

/** Launches a desktop browser with its own profile directory. */
const launch = async (tag) => {
  const userData = await mkdtemp(join(tmpdir(), `oya-qa-${tag}-`));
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
    },
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
};
/** The ids of every connected browser. */
const ids = async () => ((await api('/browsers')).body || []).map((b) => b.id);

const first = await launch('persona-a');
let firstId = null;
for (let i = 0; i < 30 && !firstId; i++) {
  firstId = (await ids())[0] || null;
  if (!firstId) await new Promise((r) => setTimeout(r, 1000));
}
let second = null;

try {
  check('J0 the first browser is connected', !!firstId, firstId || 'none');

  await step('J1', 'a persona keeps one device, and a clone gets its own', async () => {
    const { body: made } = await api('/personas', { method: 'POST', body: JSON.stringify({ name: `qa-device-${Date.now()}` }) });
    const again = (await api(`/personas/${made.id}`)).body;
    const { body: clone } = await api(`/personas/${made.id}/clone`, { method: 'POST', body: JSON.stringify({ name: `${made.name}-clone` }) });
    const cloneRead = (await api(`/personas/${clone.id}`)).body;
    const same = JSON.stringify(made.fingerprint) === JSON.stringify(again.fingerprint);
    const different = JSON.stringify(again.fingerprint) !== JSON.stringify(cloneRead.fingerprint);
    await api(`/personas/${clone.id}`, { method: 'DELETE' });
    await api(`/personas/${made.id}`, { method: 'DELETE' });
    return [same && different, `stable across reads ${same}, clone differs ${different}`];
  });

  await step('J2', 'a credential is stored sealed and never read back', async () => {
    const { body: made } = await api('/personas', { method: 'POST', body: JSON.stringify({ name: `qa-cred-${Date.now()}` }) });
    const put = await api(`/personas/${made.id}/credentials`, {
      method: 'PUT',
      body: JSON.stringify({ site: 'portal.example', username: 'qa-user', password: 'qa-secret-value' }),
    });
    const listed = await api(`/personas/${made.id}/credentials`);
    const leaked = JSON.stringify(listed.body || '').includes('qa-secret-value');
    await api(`/personas/${made.id}`, { method: 'DELETE' });
    return [put.status < 300 && !leaked, `store ${put.status}, secret in the read-back: ${leaked}`];
  });

  await step('J3', 'an MFA factor is stored and listed', async () => {
    const { body: made } = await api('/personas', { method: 'POST', body: JSON.stringify({ name: `qa-mfa-${Date.now()}` }) });
    const put = await api(`/personas/${made.id}/mfa`, {
      method: 'PUT',
      body: JSON.stringify({ domain: 'portal.example', type: 'totp', secret: 'JBSWY3DPEHPK3PXP' }),
    });
    const listed = await api(`/personas/${made.id}/mfa`);
    const shown = JSON.stringify(listed.body || '');
    const leaked = shown.includes('JBSWY3DPEHPK3PXP');
    await api(`/personas/${made.id}`, { method: 'DELETE' });
    return [put.status < 300 && shown.includes('portal.example') && !leaked, `store ${put.status}, seed leaked ${leaked}`];
  });

  await step('J4', 'signing in on one browser leaves a saved session', async () => {
    await cmd(firstId, 'navigate', { url: `${SITE}signin` });
    await new Promise((r) => setTimeout(r, 1500));
    await first.page.evaluate(() => ShellDialog.open(true));
    await first.page.waitForTimeout(500);
    await first.page.locator('#save-profile').click();
    await first.page.waitForTimeout(4000);
    const status = (await first.page.locator('#profile-save-status').innerText().catch(() => '')).trim();
    await first.page.evaluate(() => ShellDialog.close());
    const jar = await api('/pool/cookies');
    const stored = JSON.stringify(jar.body || '').includes('qa_portal_session');
    return [/saved/i.test(status) && stored, `status "${status}", cookie in the jar ${stored}`];
  });

  await step('J5', 'a second browser on the same key starts signed in', async () => {
    second = await launch('persona-b');
    let secondId = null;
    for (let i = 0; i < 40 && !secondId; i++) {
      secondId = (await ids()).find((x) => x !== firstId) || null;
      if (!secondId) await new Promise((r) => setTimeout(r, 1000));
    }
    if (!secondId) return [false, 'the second browser never enrolled'];
    await cmd(secondId, 'navigate', { url: SITE });
    await new Promise((r) => setTimeout(r, 2000));
    const { body } = await cmd(secondId, 'analyze');
    const text = JSON.stringify(body?.data || '');
    await second.page.screenshot({ path: `${OUT}/persona-second-browser.png` }).catch(() => {});
    const both = /SIGNED IN with cookie and localStorage/.test(text);
    const cookieOnly = /SIGNED IN with cookie only/.test(text);
    return [both || cookieOnly, both ? 'cookie and localStorage carried' : cookieOnly ? 'cookie only' : `signed out: ${text.slice(0, 120)}`];
  });
} catch (e) {
  check('harness', false, e.message);
} finally {
  await first.app.close().catch(() => {});
  await second?.app.close().catch(() => {});
  site.close();
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
