import { launchApp, goto, evalInTab } from './lib.mjs';
const { app } = await launchApp({ persona: { platform: process.env.PLATFORM || 'MacIntel' } });
try {
  await goto(app, 'https://deviceandbrowserinfo.com/are_you_a_bot', 10000);
  console.log(String(await evalInTab(app, 'document.body.innerText')).replace(/\n{2,}/g, '\n').slice(0, 2500));
} finally { await app.close(); }
