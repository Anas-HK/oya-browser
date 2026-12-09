/**
 * The system under test: a local Oya server (the real `server/`, started with a
 * scratch data dir and a clean environment) and headful Chrome processes attached
 * to it as `cdp` provider browsers. One API key per task, so a key's token
 * counters belong to that task alone (and a timed-out run that keeps going on the
 * server cannot bill the next task).
 *
 * The server runs with OYA_AGENT_LOG=1: it prints one line per agent tool call,
 * which is how the harness learns a step happened and takes its screenshot.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createInterface } from 'node:readline';
import { createRequire } from 'node:module';
import { CHROME_BIN, CHROME_WINDOW, CHROME_PORT_BASE, BOOT_TIMEOUT_MS, POLL_MS } from '../constants.mjs';

const SERVER_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../server');
const BROWSER_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../browser');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Polls `check` until it returns truthy or the boot timeout passes. */
async function until(what, check) {
  const end = Date.now() + BOOT_TIMEOUT_MS;
  while (Date.now() < end) {
    const v = await check().catch(() => null);
    if (v) return v;
    await sleep(POLL_MS);
  }
  throw new Error(`${what} did not come up in ${BOOT_TIMEOUT_MS / 1000}s`);
}

/** `[agent] <browserId> <tool> <args> → <result>`, as agent/loop.ts logCall prints it. */
const AGENT_LINE = /^\[agent\] (\S+) (\S+) (.*?) → (.*)$/;

export class Stack {
  /** Server env: only what it needs, so nothing from the shell (.env, Supabase, OYA_API_KEY) leaks in. */
  static env({ port, keys, dataDir, maxIterations, pageFormat }) {
    const env = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      PORT: String(port),
      API_KEYS: keys.join(','),
      OYA_DATA_DIR: dataDir,
      OYA_PROFILE_SECRET: randomBytes(32).toString('hex'),
      OYA_ALLOW_PRIVATE_TARGETS: 'true', // the CDP endpoint is Chrome on 127.0.0.1
      DOTENV_CONFIG_PATH: join(dataDir, 'no-env'),
      OYA_AGENT_LOG: '1',
      OYA_AGENT_LOG_CHARS: '400',
      CHAT_MAX_ITERATIONS: String(maxIterations),
    };
    if (pageFormat) env.OYA_PAGE_FORMAT = pageFormat;
    return env;
  }

  /** Starts the server with `keyCount` API keys (bench-0 ...); each is given the model before its task. */
  static async start({ port, keyCount, maxIterations, pageFormat, logFile }) {
    const s = new Stack();
    s.base = `http://127.0.0.1:${port}/api`;
    s.wsUrl = `ws://127.0.0.1:${port}/ws`;
    s.keys = Array.from({ length: keyCount }, (_, i) => `bench-${i}`);
    s.dataDir = mkdtempSync(join(tmpdir(), 'oya-bench-'));
    s.events = new EventEmitter();
    s.proc = spawn(process.execPath, ['src/index.ts'], {
      cwd: SERVER_DIR,
      env: Stack.env({ port, keys: s.keys, dataDir: s.dataDir, maxIterations, pageFormat }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    s.pipeLogs(logFile);
    s.proc.once('exit', (code) => code && console.error(`[agent-bench] server exited ${code}; see server.log`));
    await until('server', () => s.api(s.keys[0], 'GET', '/usage').then(() => true));
    return s;
  }

  /** Server output goes to the log file; agent lines also become events. */
  pipeLogs(logFile) {
    for (const stream of [this.proc.stdout, this.proc.stderr]) {
      createInterface({ input: stream }).on('line', (line) => {
        logFile?.write(line + '\n');
        const m = AGENT_LINE.exec(line);
        if (m) this.events.emit(m[1], { name: m[2], args: m[3], result: m[4] });
      });
    }
  }

  /** One REST call as `key`; throws on a non-2xx answer. */
  async api(key, method, path, body, signal) {
    const res = await fetch(this.base + path, {
      method,
      signal,
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path} ${res.status}: ${text.slice(0, 300)}`);
    return text.trim() ? JSON.parse(text) : {};
  }

  /** Per-key LLM config: POST /api/config, as the dashboard and `oya init` do. */
  configure(key, m) {
    return this.api(key, 'POST', '/config', {
      llm_provider: m.llm_provider,
      openai_api_key: m.apiKey,
      openai_base_url: m.baseUrl,
      chat_model: m.model,
    });
  }

  /** A fresh headful Chrome for a slot: its own throwaway profile, so every task starts clean. */
  async launchChrome(slot) {
    const port = CHROME_PORT_BASE + slot;
    const profile = mkdtempSync(join(tmpdir(), 'oya-bench-chrome-'));
    const args = [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-search-engine-choice-screen',
      `--window-size=${CHROME_WINDOW}`,
      'about:blank',
    ];
    const proc = spawn(CHROME_BIN, args, { stdio: 'ignore' });
    const url = `http://127.0.0.1:${port}`;
    await until('chrome', async () => (await fetch(`${url}/json/version`)).ok);
    return { port, url, profile, proc };
  }

  /** Kills a Chrome and deletes its profile. */
  async closeChrome(chrome) {
    chrome.proc.kill('SIGTERM');
    await Promise.race([new Promise((r) => chrome.proc.once('exit', r)), sleep(5000)]);
    chrome.proc.kill('SIGKILL');
    rmSync(chrome.profile, { recursive: true, force: true });
  }

  /**
   * A fresh Oya desktop browser for a slot: the real Electron app on its own
   * profile, which signs in with the task's key and dials this server itself. It
   * brings what a `cdp` Chrome has not: a persona (fingerprint, cookie jar, proxy),
   * the console and network logs, and the app's own recording.
   */
  async launchOya(slot, key) {
    const profile = mkdtempSync(join(tmpdir(), 'oya-bench-app-'));
    const electron = createRequire(join(BROWSER_DIR, 'package.json'))('electron');
    const env = {
      ...process.env,
      OYA_USER_DATA_DIR: profile,
      OYA_API_KEY: key,
      OYA_SERVER_URL: this.wsUrl,
      OYA_AUTO_CONNECT: 'true',
      // No debugging port: a customer's app has none, and an open one is a tell a
      // detector can reach (Runtime.enable leaves traces the page can see).
      OYA_REMOTE_DEBUGGING_PORT: '0',
    };
    const proc = spawn(electron, [join(BROWSER_DIR, 'main.js')], { cwd: BROWSER_DIR, env, stdio: 'ignore' });
    const id = await until('oya browser', () => this.connectedBrowser(key));
    return { proc, profile, id };
  }

  /** The id of a browser this key has connected, or null while none has. */
  async connectedBrowser(key) {
    const r = await this.api(key, 'GET', '/browsers');
    return (r.browsers || r || []).find?.((b) => b.connected !== false)?.id ?? null;
  }

  /** Closes an Oya desktop browser and deletes its profile. */
  async closeOya(app) {
    app.proc.kill('SIGTERM');
    await Promise.race([new Promise((r) => app.proc.once('exit', r)), sleep(5000)]);
    app.proc.kill('SIGKILL');
    rmSync(app.profile, { recursive: true, force: true });
  }

  /** Attaches a Chrome to the server as a `cdp` provider browser; answers its browser id. */
  async attach(key, chrome) {
    const r = await this.api(key, 'POST', '/browsers/start', { provider: 'cdp', wsUrl: chrome.url });
    return r.id;
  }

  /** One browser command (navigate, screenshot, ...). */
  command(key, browserId, action, params = {}) {
    return this.api(key, 'POST', `/browsers/${browserId}/command`, { action, params });
  }

  /** The key's token counters this hour. */
  async tokens(key) {
    const { current } = await this.api(key, 'GET', '/usage');
    return { hour: current.hour, input: current.chat_input_tokens || 0, output: current.chat_output_tokens || 0 };
  }

  /** Stops a browser; a browser already gone is fine. */
  stop(key, browserId) {
    return this.api(key, 'POST', `/browsers/${browserId}/stop`).catch(() => {});
  }

  /** Stops the server and deletes its scratch data (the sealed LLM keys included). */
  async close() {
    this.proc.kill('SIGTERM');
    await Promise.race([new Promise((r) => this.proc.once('exit', r)), sleep(5000)]);
    rmSync(this.dataDir, { recursive: true, force: true });
  }
}

/**
 * A raw CDP session on Chrome's first page, for harness-side setup the product has
 * no API for (a login header before the agent starts). Node's built-in WebSocket.
 */
export async function withPage(chrome, fn) {
  const pages = await (await fetch(`${chrome.url}/json/list`)).json();
  const page = pages.find((p) => p.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, fail) => ((ws.onopen = ok), (ws.onerror = fail)));
  let id = 0;
  const waiting = new Map();
  const listeners = [];
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id && waiting.has(msg.id)) waiting.get(msg.id)(msg);
    else listeners.forEach((l) => l(msg));
  };
  const send = (method, params = {}) =>
    new Promise((r) => {
      waiting.set(++id, r);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const once = (method) => new Promise((r) => listeners.push((m) => m.method === method && r(m)));
  try {
    return await fn({ send, once });
  } finally {
    ws.close();
  }
}
