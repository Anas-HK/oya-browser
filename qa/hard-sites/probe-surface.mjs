import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from '../../ui/node_modules/playwright/index.mjs';
import { launchApp, goto, evalInTab } from './lib.mjs';
const source = await readFile('surface.js', 'utf8');
const browser = await chromium.launch({ channel: 'chrome', headless: false });
const page = await (await browser.newContext()).newPage();
await page.goto('https://example.com/');
const real = await page.evaluate(source);
await browser.close();
const { app } = await launchApp({ persona: { platform: 'MacIntel' } });
await goto(app, 'https://example.com/', 3000);
const ours = await evalInTab(app, source);
await app.close();
await writeFile('results-probe/surface.json', JSON.stringify({ real, ours }, null, 1));
for (const group of ['window', 'navigator', 'document']) {
  const missing = real[group].filter((k) => !ours[group].includes(k));
  const extra = ours[group].filter((k) => !real[group].includes(k));
  console.log(`${group}: missing in Oya (${missing.length}):`, missing.join(' '));
  console.log(`${group}: only in Oya (${extra.length}):`, extra.join(' '));
}
console.log('perms real:', JSON.stringify(real.perms), '\nperms ours:', JSON.stringify(ours.perms));
console.log('notification real/ours:', real.notification, ours.notification);
console.log('values real:', JSON.stringify(real.values), '\nvalues ours:', JSON.stringify(ours.values));
