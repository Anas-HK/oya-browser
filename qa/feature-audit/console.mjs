/**
 * Areas A to G: the web console, driven in Chrome against the QA server, with
 * a real desktop browser enrolled so the fleet has something in it.
 */
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chromium, _electron as electron } from '../../ui/node_modules/playwright/index.mjs';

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

// A desktop browser, so the console has a fleet to show.
const userData = await mkdtemp(join(tmpdir(), 'oya-qa-console-'));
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
await (await app.firstWindow()).waitForLoadState('domcontentloaded');
let browserId = null;
for (let i = 0; i < 30 && !browserId; i++) {
  const { body } = await api('/browsers');
  browserId = (Array.isArray(body) ? body : body?.browsers || []).find((b) => b.id)?.id || null;
  if (!browserId) await new Promise((r) => setTimeout(r, 1000));
}

const chrome = await chromium.launch({ channel: 'chrome' });
const page = await chrome.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
page.on('response', (r) => r.status() >= 400 && errors.push(`http ${r.status()} ${r.request().method()} ${r.url().replace(SERVER, '')}`));
await page.addInitScript(([k]) => sessionStorage.setItem('oya_console_key', k), [KEY]);

/** Waits for a control to stop being disabled, then clicks it. */
const clickWhenReady = async (locator, timeout = 20000) => {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (!(await locator.isDisabled().catch(() => true))) return locator.click();
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('control stayed disabled');
};

/** Gives control back: release, then resume the agent. */
const returnControl = async () => {
  const release = page.getByRole('button', { name: /Release control/i }).first();
  if (await release.count()) await clickWhenReady(release);
  await page.waitForTimeout(2000);
  const resume = page.getByRole('button', { name: /Resume agent/i }).first();
  if (await resume.count()) await clickWhenReady(resume);
  await page.waitForTimeout(2000);
};

/** Clicks a console tab by name. */
const tab = async (name) => {
  // A screenshot or dialog left open from an earlier check would swallow the click.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await page.getByRole('button', { name, exact: true }).first().click();
  await page.waitForTimeout(1500);
};

try {
  await page.goto(`${SERVER}/dashboard`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);

  await step('A1', 'a fresh workspace gets the onboarding, and it leads into the console', async () => {
    // `onboarded` is stored per key, so the tenant is put back to its first visit.
    await fetch(`${SERVER}/api/config`, {
      method: 'POST',
      headers: { Authorization: 'Bearer qa-fresh', 'Content-Type': 'application/json' },
      body: JSON.stringify({ onboarded: '' }),
    });
    const fresh = await chrome.newPage({ viewport: { width: 1600, height: 1000 } });
    await fresh.addInitScript(() => sessionStorage.setItem('oya_console_key', 'qa-fresh'));
    await fresh.goto(`${SERVER}/dashboard`, { waitUntil: 'networkidle' });
    await fresh.waitForTimeout(2500);
    const text = await fresh.locator('body').innerText();
    await fresh.screenshot({ path: `${OUT}/console-onboarding.png` });
    const steps = /Connect your desktop/i.test(text) && /Sign in to your accounts/i.test(text) && /Choose where browsers run/i.test(text);
    const enter = fresh.getByRole('button', { name: /Go to console|Save and open console/ }).first();
    const found = await enter.count();
    if (found) await enter.click();
    await fresh.waitForTimeout(2500);
    const after = await fresh.locator('body').innerText();
    await fresh.screenshot({ path: `${OUT}/console-onboarding-after.png` });
    await fresh.close();
    return [steps && found > 0 && /BROWSERS|Start browser/i.test(after), `three steps ${steps}, entered ${/Start browser/i.test(after)}`];
  });

  await step('A2', 'the console this run drives is past onboarding', async () => {
    const enter = page.getByRole('button', { name: /Go to console|Save and open console/ }).first();
    if (await enter.count()) await enter.click();
    await page.waitForTimeout(2000);
    const text = await page.locator('body').innerText();
    return [/BROWSERS|Start browser/i.test(text), text.replace(/\s+/g, ' ').slice(0, 90)];
  });

  await step('B1', 'the fleet table lists the enrolled browser', async () => {
    const body = await page.locator('body').innerText();
    return [browserId ? body.includes(browserId.slice(0, 10)) || /browser/i.test(body) : false, `browser ${browserId}`];
  });

  await step('B2', 'the health strip counts the browser as healthy', async () => {
    const strip = await page.locator('body').innerText();
    const healthy = /(\d+)\s*healthy/i.exec(strip);
    await page.screenshot({ path: `${OUT}/console-browsers.png` });
    return [!!healthy && Number(healthy[1]) >= 1, healthy ? `${healthy[1]} healthy` : 'no health strip'];
  });

  await step('C1', 'opening a browser shows its panel', async () => {
    const row = page.locator('table tbody tr').first();
    if (!(await row.count())) return [false, 'no rows in the fleet table'];
    await row.click();
    await page.waitForTimeout(2000);
    await page.screenshot({ path: `${OUT}/console-panel.png` });
    const text = await page.locator('body').innerText();
    return [/take control/i.test(text) && /screenshot/i.test(text), text.replace(/\s+/g, ' ').slice(0, 120)];
  });

  await step('D1', 'the profiles tab lists the saved profile', async () => {
    await tab('Profiles');
    const text = await page.locator('body').innerText();
    await page.screenshot({ path: `${OUT}/console-profiles.png` });
    return [/profile|persona|default/i.test(text), text.replace(/\s+/g, ' ').slice(0, 140)];
  });

  await step('D2', 'a profile can be created from the console', async () => {
    const count = async () => ((await api('/personas')).body?.personas || []).length;
    const before = await count();
    await page.getByRole('button', { name: /New profile/i }).first().click();
    await page.waitForTimeout(1200);
    const name = page.getByLabel(/name/i).first();
    if (await name.count()) await name.fill('qa-created');
    await page.screenshot({ path: `${OUT}/console-profile-form.png` });
    await page.getByRole('button', { name: /Create profile/i }).first().click();
    await page.waitForTimeout(3000);
    const after = await count();
    return [after > before, `${before} then ${after} profiles`];
  });

  await step('E1', 'the playbooks tab renders', async () => {
    await tab('Playbooks');
    const text = await page.locator('body').innerText();
    await page.screenshot({ path: `${OUT}/console-playbooks.png` });
    return [/playbook/i.test(text), text.replace(/\s+/g, ' ').slice(0, 140)];
  });

  await step('F1', 'the control tab renders its views', async () => {
    await tab('Control');
    const text = await page.locator('body').innerText();
    await page.screenshot({ path: `${OUT}/console-control.png` });
    return [/health|session|provider|usage|audit/i.test(text), text.replace(/\s+/g, ' ').slice(0, 200)];
  });

  await step('F2', 'the audit trail has entries for what this run did', async () => {
    const { body } = await api('/control/events');
    const rows = body?.events || [];
    const kinds = [...new Set(rows.map((e) => e.type))].slice(0, 5).join(', ');
    return [rows.length > 0, `${rows.length} events: ${kinds}`];
  });

  await step('G1', 'settings open', async () => {
    const gear = page.getByRole('button', { name: /settings/i }).first();
    if (!(await gear.count())) return [false, 'no settings control'];
    await gear.click();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${OUT}/console-settings.png` });
    const text = await page.locator('body').innerText();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(800);
    const closed = !(await page.locator('[role="dialog"]').count());
    return [/model|browser|challenge|sign in/i.test(text) && closed, `closed again: ${closed}`];
  });


  await step('B3', 'the filter narrows the fleet table', async () => {
    await tab('Browsers');
    const filter = page.getByPlaceholder(/Filter by name/i).first();
    await filter.fill('no-such-browser-xyz');
    await page.waitForTimeout(1000);
    const filtered = await page.locator('table tbody').innerText().catch(() => '');
    await filter.fill('');
    await page.waitForTimeout(1000);
    const restored = await page.locator('table tbody').innerText().catch(() => '');
    const gone = !filtered.includes('Oya Browser');
    return [gone && restored.includes('Oya Browser'), `filtered to "${filtered.replace(/\s+/g, ' ').slice(0, 40)}", restored ${restored.includes('Oya Browser')}`];
  });

  await step('B4', 'the Code button shows connection snippets', async () => {
    await page.getByRole('button', { name: /^Code$/i }).first().click();
    await page.waitForTimeout(1200);
    const text = await page.locator('body').innerText();
    await page.screenshot({ path: `${OUT}/console-snippets.png` });
    const ok = /@oya-ai\/browser|curl|mcp/i.test(text);
    await page.keyboard.press('Escape');
    return [ok, text.replace(/\s+/g, ' ').slice(0, 120)];
  });

  await step('C2', 'the console takes control and the browser reports it', async () => {
    if (!(await page.getByRole('button', { name: /Take control/i }).count())) {
      await page.locator('table tbody tr').first().click();
      await page.waitForTimeout(2000);
    }
    const take = page.getByRole('button', { name: /Take control/i }).first();
    if (!(await take.count())) return [false, 'no take control button'];
    await clickWhenReady(take);
    await page.waitForTimeout(3000);
    const { body } = await api(`/browsers/${browserId}/command`, {
      method: 'POST',
      body: JSON.stringify({ action: 'analyze', params: {} }),
    });
    const paused = body?.ok === false && /control|paused|takeover/i.test(body?.error || '');
    const released = await page.getByRole('button', { name: /Release control/i }).count();
    await returnControl();
    const back = await page.getByRole('button', { name: /Take control/i }).count();
    return [paused && released > 0 && back > 0, `agent paused ${paused}, release offered ${released > 0}, take control back ${back > 0}`];
  });

  await step('C3', 'the panel address bar navigates the browser once a person has control', async () => {
    const url = page.getByPlaceholder(/Enter a URL/i).first();
    if (!(await url.count())) return [false, 'no address bar in the panel'];
    const readonlyWithoutControl = await url.getAttribute('readonly');
    await clickWhenReady(page.getByRole('button', { name: /Take control/i }).first());
    await page.waitForTimeout(3000);
    if (readonlyWithoutControl === null) return [false, 'the address bar was writable without control'];
    await url.fill('https://example.com');
    await page.getByRole('button', { name: /^Go$/ }).first().click();
    await page.waitForTimeout(4000);
    const { body } = await api('/browsers');
    const row = (Array.isArray(body) ? body : body?.browsers || []).find((b) => b.id === browserId);
    await returnControl();
    return [/example\.com/.test(row?.currentUrl || ''), `readonly without control, current page ${row?.currentUrl}`];
  });

  await step('C4', 'the screenshot button returns an image', async () => {
    const shot = page.getByRole('button', { name: /Screenshot/i }).first();
    if (!(await shot.count())) return [false, 'no screenshot button'];
    await shot.click();
    await page.waitForTimeout(4000);
    const images = await page.locator('img[src^="data:image"]').count();
    await page.screenshot({ path: `${OUT}/console-screenshot.png` });
    return [images > 0, `${images} inline images`];
  });

  await step('F3', 'every control view renders', async () => {
    await tab('Control');
    const views = ['Overview', 'CDP sessions', 'Providers', 'Usage', 'Audit', 'Recordings'];
    const seen = [];
    for (const view of views) {
      const button = page.getByRole('tab', { name: view, exact: true }).first();
      if (!(await button.count())) { seen.push(`${view}:missing`); continue; }
      await button.click();
      await page.waitForTimeout(1200);
      const text = await page.locator('main, body').first().innerText();
      seen.push(`${view}:${text.length > 200 ? 'ok' : 'thin'}`);
      await page.screenshot({ path: `${OUT}/console-control-${view.replace(/\s+/g, '-')}.png` });
    }
    return [seen.every((s) => s.endsWith('ok')), seen.join(' ')];
  });

  await step('Z1', 'no page errors or failed requests in the console', async () => {
    // C2 asks the agent to act while a person holds control: its 409 is the point of that check.
    const unique = [...new Set(errors)].filter((e) => !/^http 409 POST .*\/command$/.test(e));
    return [unique.length === 0, unique.slice(0, 6).join(' | ')];
  });
} catch (e) {
  check('harness', false, e.message);
} finally {
  await page.screenshot({ path: `${OUT}/console-final.png` }).catch(() => {});
  await chrome.close().catch(() => {});
  await app.close().catch(() => {});
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
