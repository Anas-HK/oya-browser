/**
 * Drives the real Oya Browser (browser/main.js) on live sites through
 * Playwright's Electron driver. Every helper acts on the app's active tab,
 * the BrowserView a person would be looking at.
 */
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from '../../ui/node_modules/playwright/index.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const browserDir = process.env.OYA_BROWSER_DIR || join(here, '../../browser');

/** Launches the app on a scratch profile (or `userDataDir` to keep one across restarts). */
export async function launchApp({ userDataDir, env = {}, persona = null } = {}) {
  const profile = userDataDir || (await mkdtemp(join(tmpdir(), 'oya-hard-sites-')));
  if (persona) await seedPersona(profile, persona);
  const app = await electron.launch({
    executablePath: createRequire(join(browserDir, 'package.json'))('electron'),
    args: [join(browserDir, 'main.js')],
    cwd: browserDir,
    env: { ...process.env, OYA_USER_DATA_DIR: profile, OYA_API_KEY: '', OYA_AUTO_CONNECT: 'false', ...env },
  });
  const shell = await app.firstWindow();
  await shell.waitForTimeout(2000);
  // A fresh profile opens on the welcome screen; a person who only wants to browse clicks through it.
  const browse = shell.getByText('Just browse for now');
  if (await browse.isVisible().catch(() => false)) await browse.click();
  await shell.waitForTimeout(2500);
  return { app, shell, profile };
}

/** Runs `fn(webContents, arg)` in the main process against the active tab's page. */
export function inTab(app, fn, arg) {
  return app.evaluate(
    async ({ BrowserWindow }, { source, arg }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const view = win.getBrowserViews().find((v) => !v.webContents.getURL().startsWith('file:'));
      if (!view) throw new Error('no tab is open');
      return new Function('wc', 'arg', `return (${source})(wc, arg)`)(view.webContents, arg);
    },
    { source: fn.toString(), arg },
  );
}

/** Navigates the active tab and waits for the load (or `settleMs` after a failure). */
export async function goto(app, url, settleMs = 4000) {
  await inTab(app, (wc, u) => wc.loadURL(u).catch((e) => String(e)), url);
  await new Promise((r) => setTimeout(r, settleMs));
}

/** Evaluates `expression` in the active tab's page. */
export const evalInTab = (app, expression) => inTab(app, (wc, e) => wc.executeJavaScript(e, true), expression);

/** Saves a PNG of the active tab. */
export async function shot(app, file) {
  const b64 = await inTab(app, async (wc) => (await wc.capturePage()).toPNG().toString('base64'));
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, Buffer.from(b64, 'base64'));
}

/** Types `text` into the focused element with trusted key events, then optionally presses Enter. */
export async function typeText(app, text, enter = false) {
  await inTab(app, async (wc, { text, enter }) => {
    for (const ch of text) {
      wc.sendInputEvent({ type: 'char', keyCode: ch });
      await new Promise((r) => setTimeout(r, 40 + Math.random() * 60));
    }
    if (!enter) return;
    for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: 'Enter' });
  }, { text, enter });
}

/** Waits until `expression` is truthy in the active tab, or throws after `timeoutMs`. */
export async function waitFor(app, expression, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evalInTab(app, `!!(${expression})`).catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`timed out waiting for ${expression}`);
}

/** Writes a persona into the profile store, as the server's would be after a first connect. `extra` is merged in (a mirrored persona's chromeVersion, say). */
async function seedPersona(userData, { platform, seed = `hard-sites-${platform}`, extra = {} }) {
  const require = createRequire(join(browserDir, 'package.json'));
  const { generateProfile } = require(join(browserDir, 'anonymity/fingerprint.js'));
  const profile = { ...generateProfile({ id: `qa-${platform.replace(/\W/g, '')}`, seed, platform }), ...extra };
  await mkdir(join(userData, 'profiles'), { recursive: true });
  await writeFile(join(userData, 'profiles', `${profile.id}.json`), JSON.stringify(profile));
  await writeFile(join(userData, 'profiles', 'active.json'), JSON.stringify({ activeId: profile.id }));
}
