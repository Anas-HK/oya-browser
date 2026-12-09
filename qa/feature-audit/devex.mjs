/**
 * The new developer's first five minutes, played out and timed. Nothing here
 * is a test of correctness: every line is a place a person can get stuck, and
 * the output is the transcript of what they would see.
 */
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from '../../ui/node_modules/playwright/index.mjs';
import { Oya } from '../../packages/sdk/dist/index.js';

const SERVER = process.env.QA_HTTP || 'http://127.0.0.1:3200';
const KEY = process.env.QA_KEY || 'dev-new';
const WITH_APP = process.env.QA_NO_APP !== '1';

/** Runs a step, printing what the developer sees and how long it took. */
async function moment(what, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    console.log(`  ✓ ${what}  (${Date.now() - started}ms)${detail ? `\n      ${detail}` : ''}`);
    return { ok: true };
  } catch (e) {
    console.log(`  ✗ ${what}  (${Date.now() - started}ms)\n      ${String(e.message).split('\n')[0]}`);
    return { ok: false, error: e };
  }
}

let app = null;
if (WITH_APP) {
  const userData = await mkdtemp(join(tmpdir(), 'oya-devex-'));
  app = await electron.launch({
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
  for (let i = 0; i < 30; i++) {
    if ((await oya.browser.list().catch(() => [])).length) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.log('(the desktop browser is open and connected on this key)\n');
} else {
  console.log('(nothing is running: the developer has only the SDK)\n');
}

const oya = new Oya({ apiKey: KEY, baseUrl: SERVER });
console.log('What the README tells them to run:');
let browser = null;
const started = await moment('const browser = await new Oya().browser.start()', async () => {
  browser = await oya.browser.start();
  return `got ${browser.id}`;
});

if (started.ok) {
  await moment('await browser.goto("https://example.com")', async () => {
    await browser.goto('https://example.com');
    return 'navigated';
  });
  await moment('await browser.ask("What is this page?")', async () => {
    const answer = await browser.ask('What is the heading on this page? Answer in a few words.');
    return String(answer).slice(0, 120);
  });
  await moment('await browser.stop()', async () => {
    await browser.stop();
    return 'stopped';
  });
}

console.log('\nWhat they would try next, if the first line failed:');
await moment('await oya.browser.list()', async () => {
  const list = await oya.browser.list();
  return `${list.length} browsers: ${list.map((b) => b.id).join(', ') || 'none'}`;
});

await app?.close().catch(() => {});
