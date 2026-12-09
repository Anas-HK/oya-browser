import { chromium } from '../../ui/node_modules/playwright/index.mjs';
import { launchApp, goto, evalInTab } from './lib.mjs';
const signals = (ip) => [...ip.matchAll(/Detected[^\n]*/g)].map((m) => m[0].replace(/Detected an? /, '')).join('; ') || 'CONSISTENT';
const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--disable-blink-features=AutomationControlled'] });
const page = await (await browser.newContext()).newPage();
await page.goto('https://iphey.com/'); await page.waitForTimeout(18000);
console.log('real Chrome (Playwright)'.padEnd(28), '|', signals(await page.evaluate(() => document.body.innerText)));
await browser.close();
const { app } = await launchApp();
try { await goto(app, 'https://iphey.com/', 18000); console.log('Oya, no persona'.padEnd(28), '|', signals(String(await evalInTab(app, 'document.body.innerText')))); } finally { await app.close(); }
