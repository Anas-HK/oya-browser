/** iphey's "inconsistent fingerprint": start from this machine's real device, spoof one thing at a time. */
import { createRequire } from 'node:module';
import { launchApp, goto, evalInTab } from './lib.mjs';
const require = createRequire(import.meta.url);
const { deviceScript } = require('../../browser/main/mirror/device.cjs');
const bare = await launchApp();
await goto(bare.app, 'https://example.com/', 2500);
const real = await evalInTab(bare.app, deviceScript());
await bare.app.close();
real.fonts = { available: [] };
const M2 = { vendor: 'Google Inc. (Apple)', renderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)', unmaskedVendor: 'Apple', unmaskedRenderer: 'Apple M2' };
const variants = {
  'real device': {},
  'gpu name spoofed': { webgl: M2 },
  'audio noise': { audio: { noiseSeed: 0.004 } },
  'rects noise': { rects: { noiseSeed: 0.0004 } },
  'cores+memory spoofed': { navigator: { ...real.navigator, hardwareConcurrency: 8, deviceMemory: 8 } },
  'M2 with 4 cores, 4GB': { webgl: M2, navigator: { ...real.navigator, hardwareConcurrency: 4, deviceMemory: 4 } },
  'M2 with 8 cores, 8GB': { webgl: M2, navigator: { ...real.navigator, hardwareConcurrency: 8, deviceMemory: 8 } },
  'screen spoofed': { screen: { ...real.screen, width: 1440, height: 900, availWidth: 1440, availHeight: 860 } },
};
const only = process.env.ONLY ? process.env.ONLY.split('|') : Object.keys(variants);
for (const name of only) {
  const { app } = await launchApp({ persona: { platform: 'MacIntel', seed: 'consistency', extra: { ...real, ...variants[name] } } });
  try {
    await goto(app, 'https://pixelscan.net/fingerprint-check', 30000);
    const ip = String(await evalInTab(app, 'document.body.innerText'));
    console.log(name.padEnd(22), '|', (ip.match(/Your Browser Fingerprint is \w+/) || ['?'])[0], '/', (ip.match(/(Masking detected|No masking detected)/i) || ['?'])[0]);
  } finally { await app.close(); }
}
