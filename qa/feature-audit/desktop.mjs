/**
 * Area H: the desktop app, driven as a real Electron process against the QA
 * server on :3200. Each check prints one line; the run exits non-zero if any
 * check failed. QA_ONLY=H6,H7 runs a subset.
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
const ONLY = (process.env.QA_ONLY || '').split(',').filter(Boolean);
const results = [];

/** Records one check. */
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`);
};
/** Runs a check unless QA_ONLY excludes it. */
const step = async (id, name, fn) => {
  if (ONLY.length && !ONLY.includes(id)) return;
  try {
    const [ok, detail] = await fn();
    check(`${id} ${name}`, ok, detail);
  } catch (e) {
    check(`${id} ${name}`, false, `threw: ${e.message.slice(0, 200)}`);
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
/** Sends one browser command through the API. */
const cmd = (id, action, params = {}) =>
  api(`/browsers/${id}/command`, { method: 'POST', body: JSON.stringify({ action, params }) });

// A page with something to click, type into and read back.
const fixture = createServer((req, res) => {
  if (req.url.startsWith('/set-cookie')) {
    res.setHeader('Set-Cookie', 'qa_session=abc123; Path=/; Max-Age=86400');
    res.end('<!doctype html><title>Signed in</title><h1>Signed in</h1>');
    return;
  }
  res.end(`<!doctype html><title>QA fixture</title>
    <h1 id="head">QA fixture</h1>
    <form><input id="field" name="field" placeholder="type here">
    <button id="go" type="button" onclick="document.getElementById('head').textContent='clicked'">Go</button></form>
    <a id="second" href="/two">second page</a>`);
});
await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
const FIXTURE = `http://127.0.0.1:${fixture.address().port}/`;

const userData = await mkdtemp(join(tmpdir(), 'oya-qa-desktop-'));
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
page.setDefaultTimeout(20000);
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
let id = null;

try {
  await page.waitForLoadState('domcontentloaded');
  await step('H1', 'shell window opens', async () => [(await page.title()).includes('Oya'), await page.title()]);

  await step('H2', 'desktop enrolls with the workspace', async () => {
    for (let i = 0; i < 30 && !id; i++) {
      const { body } = await api('/browsers');
      id = (Array.isArray(body) ? body : body?.browsers || []).find((b) => b.id)?.id || null;
      if (!id) await page.waitForTimeout(1000);
    }
    return [!!id, id || 'no browser appeared'];
  });

  await step('H3', 'connection pill reports connected', async () => {
    const label = await page.locator('#conn-label').innerText();
    return [/connect/i.test(label), label];
  });

  await step('H4', 'navigate command', async () => {
    const { body } = await cmd(id, 'navigate', { url: FIXTURE });
    return [body?.ok === true && body?.data?.title === 'QA fixture', JSON.stringify(body?.data || body).slice(0, 120)];
  });

  await step('H5', 'analyze returns numbered elements', async () => {
    const { body } = await cmd(id, 'analyze');
    const text = JSON.stringify(body?.data || '');
    return [body?.ok === true && text.includes('QA fixture'), `${text.length} chars`];
  });

  await step('H6', 'click acts on the page', async () => {
    const { body: analysis } = await cmd(id, 'analyze');
    const els = analysis?.data?.elements || [];
    const button = els.find((e) => (e.label || e.text || '').includes('Go'));
    if (!button) return [false, `no Go button among ${els.length} elements`];
    await cmd(id, 'click', { element_id: button.id, selector: `[data-ac-id="${button.id}"]` });
    const { body } = await cmd(id, 'analyze');
    return [JSON.stringify(body?.data || '').includes('clicked'), 'heading changed to clicked'];
  });

  await step('H7', 'type puts text in a field', async () => {
    const { body: analysis } = await cmd(id, 'analyze');
    const field = (analysis?.data?.elements || []).find((e) => e.tag === 'input' || e.type === 'input');
    if (!field) return [false, 'no input found'];
    await cmd(id, 'type', { element_id: field.id, selector: `[data-ac-id="${field.id}"]`, text: 'hello qa' });
    const { body } = await cmd(id, 'analyze');
    return [JSON.stringify(body?.data || '').includes('hello qa'), 'value read back'];
  });

  await step('H8', 'screenshot returns an image', async () => {
    const { body } = await cmd(id, 'screenshot');
    const shot = body?.data?.screenshot || '';
    return [typeof shot === 'string' && shot.length > 1000, `${shot.length} chars`];
  });

  await step('H9', 'tabs open, list, switch and close', async () => {
    const opened = await cmd(id, 'open_tab', { url: `${FIXTURE}two` });
    const tabId = opened.body?.data?.tab_id;
    const listed = await cmd(id, 'list_tabs');
    const count = (listed.body?.data?.tabs || []).length;
    await cmd(id, 'switch_tab', { tab_id: tabId });
    const closed = await cmd(id, 'close_tab', { tab_id: tabId });
    const after = await cmd(id, 'list_tabs');
    return [count >= 2 && (after.body?.data?.tabs || []).length === count - 1, `${count} tabs, closed ok=${closed.body?.ok}`];
  });

  await step('H10', 'dev panel opens and switches panes', async () => {
    await page.locator('#btn-dev').click();
    await page.waitForTimeout(600);
    const panes = [];
    for (const pane of ['chat', 'actions', 'record']) {
      const tab = page.locator(`[data-pane="${pane}"]`);
      if (await tab.count()) {
        await tab.click();
        await page.waitForTimeout(300);
        panes.push(`${pane}:${await page.locator(`#pane-${pane}`).isVisible()}`);
      }
    }
    await page.screenshot({ path: `${OUT}/desktop-panel.png` });
    return [panes.every((p) => p.endsWith('true')), panes.join(' ')];
  });

  await step('H11', 'profile save stores the session server side', async () => {
    await cmd(id, 'navigate', { url: `${FIXTURE}set-cookie` });
    await page.evaluate(() => ShellDialog.open(true));
    await page.waitForTimeout(500);
    await page.locator('#save-profile').click();
    await page.waitForTimeout(3000);
    const status = await page.locator('#profile-save-status').innerText().catch(() => '');
    const { body } = await api('/personas');
    const personas = Array.isArray(body) ? body : body?.personas || [];
    return [personas.length > 0, `status "${status.trim().slice(0, 60)}", ${personas.length} personas`];
  });


  await step('H13', 'command palette opens and filters', async () => {
    await page.evaluate(() => ShellDialog.open(false));
    await page.waitForTimeout(400);
    await page.locator('#command-search').fill('tab');
    await page.waitForTimeout(400);
    const items = await page.locator('#command-list button, #command-list [role="option"]').count();
    await page.evaluate(() => ShellDialog.close());
    return [items > 0, `${items} commands match "tab"`];
  });

  await step('H14', 'recording captures steps and exports code', async () => {
    await cmd(id, 'navigate', { url: FIXTURE });
    await page.locator('[data-pane="record"]').click();
    await page.waitForTimeout(400);
    const controlBefore = await page.locator('#control-label').innerText().catch(() => '');
    if ((await page.locator('#record-toggle').getAttribute('aria-disabled')) === 'true') {
      await page.locator('#control-action').click();
      await page.waitForTimeout(2500);
    }
    const controlAfter = await page.locator('#control-label').innerText().catch(() => '');
    console.log(`      control: "${controlBefore.trim()}" -> "${controlAfter.trim()}"`);
    await page.locator('#record-toggle').click();
    await page.waitForTimeout(800);
    const { body: analysis } = await cmd(id, 'analyze');
    const button = (analysis?.data?.elements || []).find((e) => (e.label || e.text || '').includes('Go'));
    if (button) await cmd(id, 'click', { element_id: button.id, selector: `[data-ac-id="${button.id}"]` });
    await page.waitForTimeout(1200);
    const steps = (await page.locator('#record-steps').innerText().catch(() => '')).trim();
    const count = (await page.locator('#record-count').innerText().catch(() => '')).trim();
    await page.locator('#record-toggle').click();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${OUT}/desktop-record.png` });
    return [steps.length > 0, `count "${count}", steps "${steps.replace(/\s+/g, ' ').slice(0, 90)}"`];
  });

  await step('H16', 'agent commands are refused while a person holds control', async () => {
    const { body } = await cmd(id, 'click', { element_id: 1, selector: '#go' });
    return [body?.ok === false && /control|paused|takeover/i.test(body?.error || ''), body?.error || JSON.stringify(body)];
  });

  await step('H17', 'returning control lets the agent act again', async () => {
    await page.locator('#control-action').click();
    await page.waitForTimeout(2500);
    const label = (await page.locator('#control-label').innerText().catch(() => '')).trim();
    const { body } = await cmd(id, 'analyze');
    return [body?.ok === true, `control "${label}", analyze ok=${body?.ok}`];
  });

  await step('H15', 'Ask answers a question about the page', async () => {
    await cmd(id, 'navigate', { url: FIXTURE });
    if ((await page.locator('#btn-dev').getAttribute('aria-expanded')) !== 'true') await page.locator('#btn-dev').click();
    await page.waitForTimeout(500);
    await page.locator('[data-pane="chat"]').click();
    await page.locator('#chat-input').fill('What is the heading on this page? Answer in a few words.');
    await page.locator('#chat-send').click();
    let text = '';
    for (let i = 0; i < 60; i++) {
      text = await page.locator('#chat-messages').innerText().catch(() => '');
      if (/DONE|fixture/i.test(text)) break;
      await page.waitForTimeout(1000);
    }
    await page.screenshot({ path: `${OUT}/desktop-ask.png` });
    return [/fixture/i.test(text), text.replace(/\s+/g, ' ').slice(-140)];
  });

  await step('H12', 'no page errors through the whole run', async () => [pageErrors.length === 0, pageErrors.join(' | ').slice(0, 200)]);
} catch (e) {
  check('harness', false, e.message);
} finally {
  await page.screenshot({ path: `${OUT}/desktop-final.png` }).catch(() => {});
  await app.close().catch(() => {});
  fixture.close();
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
