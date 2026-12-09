import { launchApp } from './lib.mjs';
const { app, shell } = await launchApp();
await shell.screenshot({ path: 'results-probe/shell-fresh.png' });
await app.close();
