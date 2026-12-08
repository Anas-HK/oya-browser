/**
 * Service-worker brands on stock Electron (the desktop app): a service worker used to say plain
 * "Chromium" while its page said Google Chrome, which CreepJS compared against its page and flagged.
 * The stock SW preload (src/main/tabs/sw-preload.ts) must register a per-session preload that
 * patches navigator.userAgentData in each service worker's own main world.
 */
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { app, BrowserWindow, session, protocol, ipcMain } = require('electron');
const { StockSwPreload } = require('../../src/main/tabs/sw-preload.ts');
const { buildStockWorkerScript } = require('../../anonymity/inject.js');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'oya-sw-brands-')));
app.on('window-all-closed', () => {});
/** How long the whole run may take. */
const TIMEOUT_MS = 30_000;
const deadline = setTimeout(() => {
  console.error('SW brands test timed out');
  app.exit(1);
}, TIMEOUT_MS);
/** What Chrome's own navigator.userAgentData says. */
const CHROME = [
  { brand: 'Chromium', version: '152' },
  { brand: 'Not?A_Brand', version: '24' },
  { brand: 'Google Chrome', version: '152' },
];
const META = { brands: CHROME, fullVersionList: CHROME, platform: 'macOS', mobile: false, fullVersion: '152.0.0.0' };

/** A tiny app:// site that registers a service worker, then asks it what its brands read as. */
const INDEX = `<!doctype html><script>
navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then((reg) => {
  navigator.serviceWorker.onmessage = (e) => { document.title = JSON.stringify(e.data); };
  reg.active.postMessage('go');
}).catch((e) => { document.title = 'ERR: ' + e.message; });
</script>`;
const SW = `self.onmessage = (e) => {
  e.source.postMessage({
    brands: navigator.userAgentData ? navigator.userAgentData.brands.map((b) => b.brand).join(',') : 'none',
  });
};`;

/** Serve the index and the sw, both from a local app scheme so service-worker registration is allowed. */
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, allowServiceWorkers: true, supportFetchAPI: true } },
]);

/** Load the page and read its title, which the SW's reply sets. */
async function run() {
  protocol.handle('app', (req) => {
    const url = new URL(req.url);
    if (url.pathname === '/sw.js') return new Response(SW, { headers: { 'content-type': 'text/javascript' } });
    return new Response(INDEX, { headers: { 'content-type': 'text/html' } });
  });
  const preload = new StockSwPreload(() => path.join(app.getPath('userData'), 'oya-sw-preload'));
  preload.install(session.defaultSession, buildStockWorkerScript(META));
  const win = new BrowserWindow({ show: false });
  await win.loadURL('app://x/');
  for (let i = 0; i < 100; i++) {
    const title = win.webContents.getTitle();
    if (title.startsWith('{')) return JSON.parse(title);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('the service worker never replied: ' + win.webContents.getTitle());
}

ipcMain.on('x', () => {});
app
  .whenReady()
  .then(run)
  .then(
    (out) => {
      assert.match(out.brands, /Google Chrome/, 'the service worker says Google Chrome, like its page does');
      clearTimeout(deadline);
      console.log('sw brands: ok');
      app.exit(0);
    },
    (error) => {
      console.error(error);
      app.exit(1);
    },
  );
