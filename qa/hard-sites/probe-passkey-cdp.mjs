import { inTab, launchApp, goto, evalInTab, shot, typeText, waitFor } from './lib.mjs';
const { app } = await launchApp({ persona: { platform: 'MacIntel' } });
try {
  await inTab(app, (wc) => wc.debugger.sendCommand('WebAuthn.enable', { enableUI: false }));
  await goto(app, 'https://accounts.google.com/signin', 5000);
  console.log('isUVPAA:', await evalInTab(app, 'PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()'));
  console.log('conditional:', await evalInTab(app, 'PublicKeyCredential.isConditionalMediationAvailable?.()'));
  await waitFor(app, "document.querySelector('#identifierId')");
  await evalInTab(app, "document.querySelector('#identifierId').focus()");
  await typeText(app, process.argv[2], true);
  for (const s of [8, 20]) {
    await new Promise((r) => setTimeout(r, s * 1000));
    console.log(`after +${s}s:`, (await evalInTab(app, 'document.body.innerText')).replace(/\n+/g, ' | ').slice(0, 220));
    await shot(app, `results-probe/passkey-cdp-${s}.png`);
  }
} finally {
  await app.close();
}
