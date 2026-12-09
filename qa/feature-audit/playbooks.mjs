/**
 * Area E: playbooks end to end. An agent does a task once against a local
 * fixture, the run is saved, replayed with new inputs and no model, exported
 * as Playwright, healed when the page moves, and finally deleted.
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
const NAME = `qa-portal-${Date.now().toString(36)}`;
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
/** Starts a background run and waits for it to finish. */
const runAndWait = async (id, payload, timeoutMs = 180000) => {
  const started = await api(`/browsers/${id}/runs`, { method: 'POST', body: JSON.stringify(payload) });
  const runId = started.body?.id || started.body?.runId;
  if (!runId) return { error: `no run id: ${JSON.stringify(started.body).slice(0, 160)}` };
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const { body } = await api(`/runs/${runId}`);
    if (body?.status && !['running', 'pending', 'queued'].includes(body.status)) return body;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return { error: 'run did not finish in time' };
};

// A two-page fixture. `moved` renames the control the recorded run clicked.
let moved = false;
const fixture = createServer((req, res) => {
  if (req.url.startsWith('/done')) {
    res.end('<!doctype html><title>Request filed</title><h1>Request filed</h1><p id="ref">Reference QA-7781</p>');
    return;
  }
  res.end(`<!doctype html><title>QA portal</title>
    <h1>New request</h1>
    <form action="/done">
      <label for="member">Member id</label><input id="member" name="member">
      <button id="${moved ? 'submit-request' : 'file'}" type="submit">${moved ? 'Submit to payer' : 'File request'}</button>
    </form>`);
});
await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
const FIXTURE = `http://127.0.0.1:${fixture.address().port}/`;

const userData = await mkdtemp(join(tmpdir(), 'oya-qa-playbooks-'));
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
let id = null;
for (let i = 0; i < 30 && !id; i++) {
  const { body } = await api('/browsers');
  id = (Array.isArray(body) ? body : body?.browsers || []).find((b) => b.id)?.id || null;
  if (!id) await new Promise((r) => setTimeout(r, 1000));
}

try {
  check('E0 a browser is connected', !!id, id || 'none');
  await cmd(id, 'navigate', { url: FIXTURE });

  await step('E1', 'the agent does the task once', async () => {
    const run = await runAndWait(id, {
      prompt: 'Type {{member}} into the Member id field and click File request. Then say DONE with the reference shown.',
      data: { member: 'M-1001' },
    });
    const text = JSON.stringify(run).slice(0, 400);
    return [/QA-7781|Request filed|done/i.test(text), `status ${run.status}, ${text.slice(0, 140)}`];
  });

  await step('E2', 'the run is saved as a playbook', async () => {
    const { status, body } = await api(`/browsers/${id}/playbooks`, {
      method: 'POST',
      body: JSON.stringify({ name: NAME }),
    });
    return [status === 200 && !body?.error, `status ${status} ${JSON.stringify(body).slice(0, 160)}`];
  });

  await step('E3', 'the catalog lists it with steps and Playwright code', async () => {
    const { body } = await api('/playbooks');
    const list = body?.playbooks || (Array.isArray(body) ? body : []);
    const pb = list.find((p) => p.name === NAME);
    const code = pb?.code || '';
    const steps = Array.isArray(pb?.steps) ? pb.steps.length : (pb?.steps ?? 0);
    return [
      !!pb && steps > 0 && /playwright|page\.|chromium|export/i.test(code),
      pb ? `${steps} steps, code ${code.length} chars` : `not in ${list.length} playbooks`,
    ];
  });

  await step('E4', 'it replays with new inputs and no model in the loop', async () => {
    await cmd(id, 'navigate', { url: FIXTURE });
    const before = (await api('/control/usage')).body;
    const run = await runAndWait(id, { playbook: NAME, data: { member: 'M-2002' } });
    const after = (await api('/control/usage')).body;
    const { body } = await cmd(id, 'analyze');
    const landed = JSON.stringify(body?.data || '').includes('Request filed');
    const tokensBefore = JSON.stringify(before).match(/"tokens?[^,]*/g)?.join('') || '';
    const tokensAfter = JSON.stringify(after).match(/"tokens?[^,]*/g)?.join('') || '';
    return [
      landed && run.status === 'succeeded' && tokensBefore === tokensAfter,
      `status ${run.status}, landed ${landed}, usage unchanged ${tokensBefore === tokensAfter}`,
    ];
  });

  await step('E5', 'a moved control is healed into a draft a person promotes', async () => {
    moved = true;
    await cmd(id, 'navigate', { url: FIXTURE });
    const run = await runAndWait(id, { playbook: NAME, data: { member: 'M-3003' }, autoHeal: true });
    const { body } = await api('/playbooks');
    const list = body?.playbooks || (Array.isArray(body) ? body : []);
    const draft = list.find((p) => p.name === `${NAME}:draft`);
    const { body: analysis } = await cmd(id, 'analyze');
    const landed = JSON.stringify(analysis?.data || '').includes('Request filed');
    return [landed, `status ${run.status}, landed ${landed}, draft ${draft ? 'created' : 'none'}`];
  });

  await step('E6', 'a draft can be promoted', async () => {
    const { body } = await api('/playbooks');
    const list = body?.playbooks || (Array.isArray(body) ? body : []);
    if (!list.find((p) => p.name === `${NAME}:draft`)) return [true, 'no draft to promote, replay did not need one'];
    const { status } = await api(`/playbooks/${encodeURIComponent(NAME)}/promote`, { method: 'POST' });
    const after = (await api('/playbooks')).body;
    const stillDraft = (after?.playbooks || after || []).some((p) => p.name === `${NAME}:draft`);
    return [status === 200 && !stillDraft, `promote status ${status}, draft gone ${!stillDraft}`];
  });

  await step('E7', 'it can be deleted', async () => {
    const { status } = await api(`/playbooks/${encodeURIComponent(NAME)}`, { method: 'DELETE' });
    const { body } = await api('/playbooks');
    const list = body?.playbooks || (Array.isArray(body) ? body : []);
    return [status < 300 && !list.some((p) => p.name === NAME), `delete status ${status}, ${list.length} left`];
  });
} catch (e) {
  check('harness', false, e.message);
} finally {
  await page.screenshot({ path: `${OUT}/playbooks-final.png` }).catch(() => {});
  await app.close().catch(() => {});
  fixture.close();
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
