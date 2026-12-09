import { launchApp } from './lib.mjs';
const { app, shell } = await launchApp();
await shell.click('#conn-pill');
await shell.waitForTimeout(900);
await shell.screenshot({ path: 'results-probe/dialog-import.png' });
console.log(await shell.evaluate(() => [...document.querySelectorAll('#import-source option')].map((o) => o.textContent)));
console.log(await shell.evaluate(() => document.getElementById('import-status').textContent));
await app.close();
