import { inTab, launchApp, goto, evalInTab } from './lib.mjs';
const { app } = await launchApp({ persona: { platform: 'MacIntel' } });
const get = (allow) => `(async () => { const t = Date.now(); try { await navigator.credentials.get({ publicKey: { challenge: new Uint8Array(32), timeout: 300000, ${allow ? "allowCredentials: [{ type: 'public-key', id: new Uint8Array(32) }]," : ''} userVerification: 'preferred' } }); return 'resolved'; } catch (e) { return e.name + ' after ' + (Date.now() - t) + 'ms'; } })()`;
const race = (p) => Promise.race([p, new Promise((r) => setTimeout(() => r('STILL PENDING after 10s'), 10000))]);
try {
  await inTab(app, async (wc) => {
    await wc.debugger.sendCommand('WebAuthn.enable', { enableUI: false });
    await wc.debugger.sendCommand('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'usb', hasResidentKey: false, hasUserVerification: false, isUserVerified: false, automaticPresenceSimulation: true } });
  });
  await goto(app, 'https://example.com/', 3000);
  console.log('isUVPAA          :', await evalInTab(app, 'PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()'));
  console.log('allowCredentials :', await race(evalInTab(app, get(true))));
  await goto(app, 'https://example.com/?2', 3000);
  console.log('discoverable     :', await race(evalInTab(app, get(false))));
} finally {
  await app.close();
}
