// Fixture site + logging CDP shim + the customer's Playwright script.
const http = require('node:http');
const fs = require('node:fs');
const { WebSocketServer, WebSocket } = require('ws');
const { chromium } = require('playwright-core');
const TOKEN = process.env.TOKEN;
const UP = process.env.UP || 'ws://127.0.0.1:9222/devtools/browser';
const LOG = process.env.LOG || '/tmp/cdp.log';
const log = fs.createWriteStream(LOG);
const SIGNIN = `<!doctype html><title>Sign in</title>
<form action="/done" method="get"><label>Email <input type="email" name="email"></label>
<label><input type="checkbox" name="agree"> I agree</label>
<button type="submit">Sign in</button></form><p data-testid="x">hello</p><p>y text</p>`;
const site = http.createServer((req, res) => {
  res.setHeader('content-type', 'text/html');
  if (req.url.startsWith('/done')) return res.end(`<!doctype html><title>Done</title><p data-testid="x">Signed in</p><p>y welcome</p><script>fetch('/api')</script>`);
  if (req.url.startsWith('/api')) return res.end('{}');
  res.end(SIGNIN);
});
const pending = new Map();
const shim = new WebSocketServer({ port: 9333, host: '127.0.0.1' });
shim.on('connection', (down) => {
  const up = new WebSocket(UP, { headers: { authorization: `Bearer ${TOKEN}` } });
  const queue = [];
  up.on('open', () => queue.splice(0).forEach((m) => up.send(m)));
  down.on('message', (m) => {
    const msg = JSON.parse(m.toString());
    pending.set(msg.id, msg);
    log.write(`> ${JSON.stringify(msg).slice(0, 600)}\n`);
    up.readyState === 1 ? up.send(m.toString()) : queue.push(m.toString());
  });
  up.on('message', (m) => {
    const msg = JSON.parse(m.toString());
    if (msg.id !== undefined) {
      const req = pending.get(msg.id);
      log.write(`< ${msg.error ? 'ERR ' + req?.method + ' ' + JSON.stringify(msg.error) : 'ok ' + req?.method + ' ' + JSON.stringify(msg.result).slice(0, 300)}\n`);
    } else log.write(`* ${JSON.stringify(msg).slice(0, 400)}\n`);
    down.send(m.toString());
  });
  up.on('close', (c, r) => { log.write(`upstream closed ${c} ${r}\n`); down.close(); });
  up.on('error', (e) => log.write(`upstream error ${e.message}\n`));
  down.on('close', () => up.close());
});
const step = async (name, fn) => { const t = Date.now(); try { const v = await fn(); console.log(`PASS ${name} (${Date.now() - t}ms)`, typeof v === 'object' ? '' : (v ?? '')); return v; } catch (e) { console.log(`FAIL ${name}: ${e.message.split('\n')[0]}`); throw e; } };
(async () => {
  await new Promise((r) => site.listen(8088, '127.0.0.1', r));
  const base = 'http://localhost:8088';
  let browser;
  try {
    browser = await step('connectOverCDP', () => chromium.connectOverCDP('ws://127.0.0.1:9333/devtools/browser', { timeout: 30000 }));
    const context = browser.contexts()[0];
    await step('clearCookies', () => context.clearCookies());
    const page = await step('page', async () => context.pages()[0] ?? (await context.newPage()));
    page.setDefaultTimeout(15000);
    const response = await step('goto', async () => { const r = await page.goto(`${base}/sign-in`); return r ? `status ${r.status()}` : 'NULL response'; });
    await step('fill', () => page.getByRole('textbox', { name: 'Email' }).fill('a@b.c'));
    await step('check', () => page.getByRole('checkbox').check());
    await step('click', () => page.getByRole('button', { name: 'Sign in' }).click());
    await step('networkidle', () => page.waitForLoadState('networkidle'));
    await step('isVisible', () => page.getByTestId('x').isVisible());
    await step('innerText', () => page.getByText('y welcome').innerText());
    await step('evaluate', () => page.evaluate(() => document.title));
    await step('reload', () => page.reload());
    await step('screenshot', async () => (await page.screenshot({ fullPage: true })).length);
    const p2 = await step('newPage', () => context.newPage());
    await step('goto2', async () => (await p2.goto(`${base}/sign-in`))?.status());
    await step('isEnabled', () => p2.getByRole('button', { name: 'Sign in' }).isEnabled());
    await step('waitFor', () => p2.locator('form').waitFor());
    await step('closePage', () => p2.close());
    await step('close', () => browser.close());
    console.log('ALL PASSED');
  } catch {
    console.log('STOPPED');
  } finally {
    process.exit(0);
  }
})();
