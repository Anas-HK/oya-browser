/** Does Google's sign-in accept this browser? Submits an identifier only, never a password. */
import { launchApp, goto, evalInTab, shot, typeText, waitFor } from './lib.mjs';
const [out = 'results-probe', email] = process.argv.slice(2);
if (!email) throw new Error('usage: probe-google.mjs <outDir> <email>');
const persona = process.env.PLATFORM ? { platform: process.env.PLATFORM, extra: process.env.CHROME_VERSION ? { chromeVersion: process.env.CHROME_VERSION } : {} } : null;
const { app } = await launchApp({ persona });
try {
  await goto(app, 'https://accounts.google.com/signin', 6000);
  await waitFor(app, "document.querySelector('#identifierId')");
  await evalInTab(app, "document.querySelector('#identifierId').focus()");
  await typeText(app, email, true);
  await new Promise((r) => setTimeout(r, 9000));
  const text = (await evalInTab(app, 'document.body.innerText')).replace(/\n+/g, ' | ');
  const verdict = /may not be secure|couldn.t sign you in/i.test(text) ? 'REJECTED' : /password|passkey|verify it.s you|2-step|welcome/i.test(text) ? 'ACCEPTED' : 'UNKNOWN';
  console.log(JSON.stringify({ verdict, ua: await evalInTab(app, 'navigator.userAgent + " | " + navigator.platform + " | " + navigator.userAgentData.platform'), url: (await evalInTab(app, 'location.href')).slice(0, 90), text: text.slice(0, 260) }, null, 1));
  await shot(app, `${out}/google-after-identifier.png`);
} finally {
  await app.close();
}
