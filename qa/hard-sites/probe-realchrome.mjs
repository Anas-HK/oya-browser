import { chromium } from '../../ui/node_modules/playwright/index.mjs';
const browser = await chromium.launch({ channel: 'chrome', headless: false });
const page = await (await browser.newContext()).newPage();
await page.goto('https://example.com/');
console.log(JSON.stringify(await page.evaluate(async () => {
  const keys = Object.keys(window);
  return {
    chromeIndex: keys.indexOf('chrome') + ' of ' + keys.length, afterChrome: keys.slice(keys.indexOf('chrome') + 1, keys.indexOf('chrome') + 6),
    notification: Notification.permission, perm: (await navigator.permissions.query({ name: 'notifications' })).state,
    share: 'share' in navigator, canShare: 'canShare' in navigator, pdf: navigator.pdfViewerEnabled,
    chromeKeys: Object.keys(window.chrome || {}), ua: navigator.userAgent.match(/Chrome\/[\d.]+/)[0],
  };
})));
await browser.close();
