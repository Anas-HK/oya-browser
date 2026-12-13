/** Verify an external Playwright client against a disposable Oya build. Only Oya starts a browser. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
const executable = process.env.OYA_NATIVE_ENGINE || (await import('electron')).default;

const token = randomBytes(32).toString('hex');
const headers = { Authorization: `Bearer ${token}` };
const viewport = { width: 1280, height: 900 };
const metrics = { ...viewport, deviceScaleFactor: 1, mobile: false };
const locale = 'en-US';
const native = !!process.env.OYA_NATIVE_ENGINE;
const timezoneId = native ? 'America/Los_Angeles' : 'UTC';

/** Reserve a loopback port so an existing user session cannot receive the test. */
async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Wait for authenticated discovery, failing promptly if this build cannot boot. */
async function discover(child, port) {
  for (let attempt = 0; attempt < 200; attempt++) {
    assert.equal(child.exitCode ?? child.signalCode, null, 'Oya exited before discovery');
    const url = `http://127.0.0.1:${port}/json/version`;
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(1000) }).catch(() => null);
    if (response?.ok) return response.json();
    await delay(100);
  }
  throw Error('Oya discovery timed out');
}

/** No external site or model is involved. The response can only come from Fetch.fulfillRequest. */
async function exercise(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', metrics);
  await context.route('**/*', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Reports</h1><button>Review</button>' }),
  );
  await page.goto('http://webarena.test/admin', { waitUntil: 'domcontentloaded' });
  await cdp.send('Emulation.setDeviceMetricsOverride', metrics);
  const actual = await page.evaluate(() => [
    globalThis.innerWidth,
    globalThis.innerHeight,
    navigator.language,
    Intl.DateTimeFormat().resolvedOptions().timeZone,
  ]);
  assert.deepEqual(actual, [viewport.width, viewport.height, locale, timezoneId]);
  if (native) await checkIsolation(page, context.browser());
  assert.match(await page.locator('body').ariaSnapshot(), /button "Review"/);
  await assert.rejects(cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Tokyo' }), /persona/);
  return page;
}

/** A different cold context and a worker must see their own zone even when the host differs. */
async function checkIsolation(page, browser) {
  const other = await browser.newContext({ timezoneId: 'Europe/Paris' });
  try {
    const tab = await other.newPage();
    assert.equal(await tab.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'Europe/Paris');
    const observed = await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const source = 'postMessage(Intl.DateTimeFormat().resolvedOptions().timeZone)';
          const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
          const worker = new globalThis.Worker(url);
          worker.onmessage = (event) => {
            worker.terminate();
            URL.revokeObjectURL(url);
            resolve(event.data);
          };
          worker.onerror = () => reject(Error('Worker failed'));
        }),
    );
    assert.equal(observed, timezoneId);
  } finally {
    await other.close();
  }
}

/** Check discovery agrees with the command channel and closing the private profile releases the tab. */
async function verify(discovery) {
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.connectOverCDP(discovery.webSocketDebuggerUrl, { headers, timeout: 10000 });
  try {
    assert.match(browser.version(), /^[1-9]\d*\.\d+\.\d+\.\d+$/);
    assert.equal(discovery.Browser, `Oya/${browser.version()}`);
    const context = await browser.newContext({
      viewport,
      locale,
      timezoneId,
      serviceWorkers: 'block',
      deviceScaleFactor: 1,
    });
    const page = await exercise(context).finally(() => context.close());
    assert.ok(page.isClosed());
    assert.ok(!browser.contexts().includes(context));
  } finally {
    await browser.close();
  }
}

const port = await freePort();
process.env.TMPDIR = await realpath(tmpdir());
const profile = await mkdtemp(join(tmpdir(), 'oya-private-'));
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('OYA_') && key !== 'ELECTRON_RUN_AS_NODE'),
);
Object.assign(env, {
  OYA_USER_DATA_DIR: profile,
  OYA_AUTO_CONNECT: 'false',
  OYA_NATIVE_CDP_PORT: String(port),
  OYA_NATIVE_CDP_TOKEN: token,
  TZ: native ? 'America/Chicago' : timezoneId,
  LANG: 'en_US.UTF-8',
});
let child, timeout, interrupted;
/** Keep the parent alive to reap Oya and remove the private profile after cancellation. */
function cancel(signal) {
  interrupted = signal;
  process.exitCode = 1;
  if (child && child.exitCode === null && !child.signalCode) child.kill(signal);
}
const signals = ['SIGINT', 'SIGTERM'];
for (const signal of signals) process.on(signal, cancel);
try {
  await writeFile(join(profile, 'config.json'), JSON.stringify({ ui: { importOffered: true } }));
  if (interrupted) throw Error('Oya test cancelled');
  child = spawn(executable, ['.', '--lang=en-US'], { env, stdio: 'ignore' });
  timeout = setTimeout(() => child.kill('SIGKILL'), 45000);
  await once(child, 'spawn');
  await verify(await discover(child, port));
  if (!interrupted)
    console.log('PASS Oya private context, version, viewport, locale, timezone, fulfillment, ARIA and cleanup');
} finally {
  if (child?.pid && child.exitCode === null && !child.signalCode) {
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }
  clearTimeout(timeout);
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  for (const signal of signals) process.off(signal, cancel);
}
