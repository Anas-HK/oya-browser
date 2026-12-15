/** Native HTTPS reads exercise the production handlers. Stop at the final callback to protect the host clipboard. */
const assert = require('node:assert/strict');
const { app, BrowserWindow, session } = require('electron');
const { MediaPermissions } = require('../../src/main/app/media-permissions.ts');
const { ClipboardPermissions } = require('../../src/main/app/clipboard-permissions.ts');
const { installPermissions } = require('../../src/main/identity/permissions.ts');

const profile = process.env.OYA_CLIPBOARD_PROFILE;
if (!profile) throw Error('Run desktop-clipboard.mjs with a disposable profile');
app.setPath('userData', profile);
const url = 'https://remote.test/session';

/** Real focus and navigation with a controlled human decision and tab owner. */
function consent(window, state) {
  const deps = {
    electron: {
      dialog: {
        showMessageBox: async (parent, options) => {
          assert.equal(parent, window);
          state.prompts.push(options.message);
          return { response: state.response };
        },
      },
    },
    shell: { window },
    tabs: { activeTabId: 1, getActiveView: () => ({ webContents: window.webContents }) },
    agentTab: { humanMay: () => state.human },
    governance: { configuration: null },
    persona: { partitionName: () => 'clipboard-test' },
  };
  deps.mediaPermissions = new MediaPermissions(deps);
  return new ClipboardPermissions(deps);
}

/** Expose real query results, but deny data access even when the service allows the read. */
function protectedSession(ses, state) {
  return {
    setPermissionCheckHandler: (check) => ses.setPermissionCheckHandler((...args) => !state.reading && check(...args)),
    setPermissionRequestHandler: (request) =>
      ses.setPermissionRequestHandler((wc, name, reply, details) => {
        request(
          wc,
          name,
          (allowed) => {
            state.answers.push([name, allowed]);
            reply(false);
          },
          details,
        );
      }),
  };
}

/** Check the browser's decision without ever reading or overwriting the person's clipboard. */
async function read(wc, state, expected) {
  state.reading = true;
  const result = await wc.executeJavaScript('navigator.clipboard.readText().then(() => true, e => e.name)', true);
  state.reading = false;
  assert.equal(result, 'NotAllowedError');
  assert.deepEqual(state.answers.splice(0), [['clipboard-read', expected]]);
}

/** Chromium asks the production check handler directly, with the real frame and origin. */
const query = (wc) => wc.executeJavaScript("navigator.permissions.query({name:'clipboard-read'}).then(p => p.state)");

/** One document, a retry, repeated reads, a takeover, and a fresh document at the same URL. */
async function run() {
  await app.whenReady();
  const ses = session.fromPartition('clipboard-test');
  ses.protocol.handle('https', (request) =>
    request.url.endsWith('/empty')
      ? new Response(null, { status: 204 })
      : new Response('<title>Oya clipboard check</title>', { headers: { 'content-type': 'text/html' } }),
  );
  const window = new BrowserWindow({ width: 600, height: 400, webPreferences: { session: ses, sandbox: true } });
  const state = { human: true, response: 0, prompts: [], answers: [] };
  const clipboard = consent(window, state);
  installPermissions(protectedSession(ses, state), undefined, undefined, undefined, undefined, clipboard);
  const wc = window.webContents;
  await window.loadURL(url);
  window.focus();
  wc.focus();
  assert.equal(await query(wc), 'denied');
  await read(wc, state, false);
  state.response = 1;
  await read(wc, state, false);
  assert.equal(state.prompts.length, 1);
  clipboard.forget('clipboard-test');
  await read(wc, state, true);
  await wc.executeJavaScript('window.originalDocument = true');
  await window
    .loadURL('https://remote.test/empty')
    .catch((err) => assert.ok(['ERR_FAILED', 'ERR_ABORTED'].includes(err.code)));
  assert.equal(await wc.executeJavaScript('window.originalDocument'), true);
  await read(wc, state, true);
  assert.equal(await query(wc), 'granted');
  state.human = false;
  assert.equal(await query(wc), 'denied');
  await read(wc, state, false);
  state.human = true;
  await window.loadURL(url);
  assert.equal(await query(wc), 'denied');
  await read(wc, state, true);
  clipboard.forget('clipboard-test');
  assert.equal(await query(wc), 'denied');
  assert.deepEqual(state.prompts, Array(3).fill('Allow clipboard access?'));
  window.destroy();
  console.log('desktop clipboard: permission decisions passed, OS data access suppressed');
  app.exit(0);
}

run().catch((error) => {
  console.error(error);
  app.exit(1);
});
