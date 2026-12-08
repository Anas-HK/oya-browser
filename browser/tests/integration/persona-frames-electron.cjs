/**
 * Child frames on stock Electron (the desktop app): the tab preload never runs in a frame's initial
 * empty document, so a src-less iframe used to show the runtime's own window.chrome, brands and
 * toString (sannysoft's HEADCHR_IFRAME, CreepJS's phantom and three-deep "behemoth" iframes). Each child must read exactly as
 * its top page, read synchronously the way those detectors do, under a CSP without unsafe-eval and
 * without a single violation, and with a cross-process frame ahead of it in the tree.
 */
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { STOCK_PERSONA } = require('../../src/shared/stock-persona.ts');
const { buildInjectionScript } = require('../../anonymity/inject.js');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'oya-persona-frames-')));
app.commandLine.appendSwitch('site-per-process');
app.on('window-all-closed', () => {});
/** How long the whole run may take. */
const TIMEOUT_MS = 60_000;
/** How long a page gets to report. */
const SETTLE_MS = 2000;
const deadline = setTimeout(() => {
  console.error('Persona frames test timed out');
  app.exit(1);
}, TIMEOUT_MS);
/** What Chrome's own navigator.userAgentData says; stock Electron says only Chromium. */
const CHROME = [
  { brand: 'Chromium', version: '152' },
  { brand: 'Not?A_Brand', version: '24' },
  { brand: 'Google Chrome', version: '152' },
];
const META = { brands: CHROME, fullVersionList: CHROME, platform: 'macOS', mobile: false, fullVersion: '152.0.0.0' };
const SOURCE = buildInjectionScript(null, { userAgentMetadata: META, childFramesParam: STOCK_PERSONA.FRAME_RUNNER });

/** What a realm shows a detector, read from the top page. */
const READ = `const read = (w) => ({
  chrome: Object.keys(w.chrome || {}).join(','),
  brands: w.navigator.userAgentData.brands.map((b) => b.brand).join(','),
  ownMask: w.Function.prototype.toString.call(w.Function.prototype.toString),
  topMask: w.Function.prototype.toString.call(Function.prototype.toString),
});`;

/** The page: a cross-origin frame first, then each way detectors make a phantom frame, read at once. */
const page = (other) => `<!doctype html><body><script>
let violations = 0;
document.addEventListener('securitypolicyviolation', () => violations++, true);
${READ}
// Before the cross-process frame: Electron's frame tree stops at one, and selectors cannot reach into a shadow root.
const host = document.createElement('div');
document.body.appendChild(host);
const shadow = host.attachShadow({ mode: 'open' });
shadow.innerHTML = '<iframe></iframe>';
const shadowRead = read(shadow.firstChild.contentWindow);
const cross = document.createElement('iframe');
cross.src = '${other}/blank';
cross.onload = () => {
  const out = { top: read(window), shadow: shadowRead };
  const n = window.length;
  const frag = new DocumentFragment();
  const div = document.createElement('div');
  frag.appendChild(div);
  div.innerHTML = '<iframe></iframe>';
  document.body.appendChild(frag);
  out.phantom = read(window[n]);
  // CreepJS's "behemoth": two more frames, each made from inside the last before any navigates.
  const nest = (w) => {
    const div = w.document.createElement('div');
    div.innerHTML = '<div><iframe></iframe></div>';
    w.document.body.appendChild(div);
    return div.firstChild.firstChild.contentWindow;
  };
  out.behemoth = read(nest(nest(window[n])));
  const srcdoc = document.createElement('iframe');
  srcdoc.srcdoc = 'x';
  document.body.appendChild(srcdoc);
  out.srcdoc = typeof (srcdoc.contentWindow.chrome || {}).loadTimes;
  document.body.insertAdjacentHTML('beforeend', '<iframe id="adj"></iframe>');
  out.adjacent = read(document.getElementById('adj').contentWindow);
  const later = document.createElement('iframe');
  later.src = '/blank';
  later.onload = () => { out.navigated = read(later.contentWindow); out.violations = violations; window.__result = out; };
  document.body.appendChild(later);
};
document.body.appendChild(cross);
</script>`;

/** One handler for both origins; every page carries a CSP without unsafe-eval. */
function handle(req, res) {
  res.setHeader('Content-Type', 'text/html');
  res.setHeader('Content-Security-Policy', "script-src 'unsafe-inline'");
  res.end(req.url === '/blank' ? '<!doctype html><p>blank</p>' : page(`http://localhost:${second.address().port}`));
}
const server = http.createServer(handle);
const second = http.createServer(handle);

/** Loads the page with the real tab preload and answers what it reported. */
async function load() {
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegrationInSubFrames: true,
      additionalArguments: [STOCK_PERSONA.ARGUMENT],
      preload: path.resolve(__dirname, '../../out/preload/recording.js'),
    },
  });
  await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  return win.webContents.executeJavaScript('window.__result');
}

/** Every child realm reads as the top page does. */
async function run() {
  await new Promise((resolve) => server.listen(0, resolve));
  await new Promise((resolve) => second.listen(0, resolve));
  ipcMain.on(STOCK_PERSONA.CHANNEL, (event) => (event.returnValue = SOURCE));
  const out = await load();
  assert.ok(out, 'the page reported');
  const native = 'function toString() { [native code] }';
  assert.equal(out.top.chrome, 'loadTimes,csi,app', 'the top page has Chrome’s window.chrome');
  assert.match(out.top.brands, /Google Chrome/, 'the top page says Google Chrome');
  for (const realm of ['phantom', 'behemoth', 'shadow', 'adjacent', 'navigated']) {
    assert.deepEqual(
      out[realm],
      { ...out.top, ownMask: native, topMask: native },
      `${realm} frame reads as the top page`,
    );
  }
  assert.equal(out.top.ownMask, native, 'the mask reads as native in its own realm');
  assert.equal(out.srcdoc, 'function', 'a srcdoc frame read on append has chrome.loadTimes (HEADCHR_IFRAME)');
  assert.equal(out.violations, 0, 'patching a child frame never trips the page’s CSP');
}

app
  .whenReady()
  .then(run)
  .then(
    () => {
      clearTimeout(deadline);
      console.log('persona frames: ok');
      app.exit(0);
    },
    (error) => {
      console.error(error);
      app.exit(1);
    },
  );
