import { chromium } from '../../ui/node_modules/playwright/index.mjs';
const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--disable-blink-features=AutomationControlled'] });
const page = await (await browser.newContext()).newPage();
for (const url of ['https://www.google.com/search?q=oya+browser+automation', 'https://www.g2.com/categories/crm', 'https://www.hyatt.com/search/New%20York']) {
  await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(9000);
  const text = await page.evaluate(() => document.body?.innerText || '').catch(() => '');
  console.log(new URL(url).hostname.padEnd(16), '|', (await page.title()).slice(0, 50).padEnd(50), '|', text.replace(/\s+/g, ' ').slice(0, 90));
}
await browser.close();
