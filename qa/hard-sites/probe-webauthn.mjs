import { inTab, launchApp, goto, evalInTab } from './lib.mjs';
const { app } = await launchApp({ persona: { platform: 'MacIntel' } });
const tryGet = `(async () => { const t = Date.now(); try { await navigator.credentials.get({ publicKey: { challenge: new Uint8Array(32), timeout: 4000, userVerification: 'preferred' } }); return 'resolved'; } catch (e) { return e.name + ': ' + e.message + ' after ' + (Date.now() - t) + 'ms'; } })()`;
try {
  await goto(app, 'https://example.com/', 5000);
  await inTab(app, (wc) => wc.debugger.sendCommand('WebAuthn.enable', { enableUI: false }));
  await goto(app, 'https://example.com/?2', 3000);
  console.log('cdp-env :', await Promise.race([evalInTab(app, tryGet), new Promise((r) => setTimeout(() => r('STILL PENDING after 12s'), 12000))]));
} finally {
  await app.close();
}
