import { launchApp } from './lib.mjs';
const { app } = await launchApp();
console.log(await app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => [w.id, w.getType(), w.getURL().slice(0, 80)])));
await app.close();
