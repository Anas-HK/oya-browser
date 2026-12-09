/**
 * Area I: the programmable surfaces. The SDK, the MCP endpoints (per browser
 * and pool), the CDP gateway's discovery, and the CLI, all against the QA
 * server with one desktop browser connected.
 */
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from '../../ui/node_modules/playwright/index.mjs';
import { Oya } from '../../packages/sdk/dist/index.js';

const run = promisify(execFile);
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
/** One JSON-RPC call to an MCP endpoint. */
const mcp = async (path, method, params = {}, id = 1) => {
  const res = await fetch(`${SERVER}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${KEY}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  const text = await res.text();
  const json = text.startsWith('event:') ? JSON.parse(text.split('data: ')[1] || '{}') : JSON.parse(text || '{}');
  return { status: res.status, json };
};

const userData = await mkdtemp(join(tmpdir(), 'oya-qa-surfaces-'));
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
const oya = new Oya({ apiKey: KEY, baseUrl: SERVER });
let id = null;
for (let i = 0; i < 30 && !id; i++) {
  const list = await oya.browser.list().catch(() => []);
  id = list.find((b) => b.id)?.id || null;
  if (!id) await new Promise((r) => setTimeout(r, 1000));
}

try {
  await step('I1', 'the SDK lists the running browser', async () => {
    const list = await oya.browser.list();
    return [list.length > 0 && !!id, `${list.length} browsers, first ${id}`];
  });

  await step('I2', 'the SDK reattaches and drives it', async () => {
    const browser = await oya.browser.get(id);
    await browser.goto('https://example.com');
    const analysis = await browser.analyze();
    return [/Example Domain/i.test(JSON.stringify(analysis)), 'goto and analyze through the SDK'];
  });

  await step('I3', 'the SDK reads personas, playbooks and usage', async () => {
    const [personas, playbooks, usage] = await Promise.all([
      oya.personas.list(),
      oya.playbooks.list(),
      oya.usage(),
    ]);
    const n = (x) => (Array.isArray(x) ? x.length : Object.keys(x || {}).length);
    return [n(personas) >= 0 && !!usage, `${n(personas)} personas, ${n(playbooks)} playbooks, usage keys ${n(usage)}`];
  });

  await step('I4', 'the per-browser MCP endpoint lists its tools', async () => {
    await mcp(`/mcp/${id}`, 'initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'qa', version: '1' },
    });
    const { status, json } = await mcp(`/mcp/${id}`, 'tools/list', {}, 2);
    const tools = json?.result?.tools || [];
    return [status === 200 && tools.length > 0, `status ${status}, ${tools.length} tools`];
  });

  await step('I5', 'the pool MCP endpoint lists its tools', async () => {
    await mcp('/mcp/pool', 'initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'qa', version: '1' },
    });
    const { status, json } = await mcp('/mcp/pool', 'tools/list', {}, 2);
    const tools = (json?.result?.tools || []).map((t) => t.name);
    return [status === 200 && tools.length > 0, `status ${status}, ${tools.length} tools: ${tools.slice(0, 6).join(', ')}`];
  });

  await step('I6', 'the pool MCP endpoint runs a tool', async () => {
    const { status, json } = await mcp('/mcp/pool', 'tools/call', { name: 'pool_status', arguments: {} }, 3);
    const text = JSON.stringify(json?.result || json).slice(0, 200);
    return [status === 200 && !json?.error, `status ${status}, ${text}`];
  });

  await step('I7', 'the CDP gateway answers discovery', async () => {
    const res = await fetch(`${SERVER}/json/version?token=${KEY}`);
    const body = await res.json().catch(() => ({}));
    return [res.status === 200 && !!body.webSocketDebuggerUrl, `status ${res.status}, ${JSON.stringify(body).slice(0, 140)}`];
  });

  await step('I8', 'the CLI lists browsers against this server', async () => {
    const cli = fileURLToPath(new URL('../../packages/cli/dist/index.js', import.meta.url));
    const { stdout } = await run('node', [cli, 'ls'], {
      env: { ...process.env, OYA_API_KEY: KEY, OYA_BASE_URL: SERVER, NO_COLOR: '1' },
      timeout: 60000,
    });
    return [stdout.includes(id.slice(0, 8)) || /browser/i.test(stdout), stdout.replace(/\s+/g, ' ').slice(0, 140)];
  });

  await step('I9', 'a key only sees its own browsers', async () => {
    const other = new Oya({ apiKey: 'qa-fresh', baseUrl: SERVER });
    const mine = await oya.browser.list();
    const theirs = await other.browser.list();
    return [mine.length > 0 && theirs.length === 0, `${mine.length} for qa-key, ${theirs.length} for qa-fresh`];
  });
} catch (e) {
  check('harness', false, e.message);
} finally {
  await app.close().catch(() => {});
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
