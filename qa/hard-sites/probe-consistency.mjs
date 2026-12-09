/** Which part of a generated persona do pixelscan and iphey call inconsistent? Compare variants of one persona. */
import { launchApp, goto, evalInTab } from './lib.mjs';
const REAL = { canvas: { noiseSeed: null }, audio: { noiseSeed: null }, rects: { noiseSeed: null } };
const variants = {
  generated: {},
  'no-noise': REAL,
  'canvas-real': { canvas: { noiseSeed: null } },
  'audio-real': { audio: { noiseSeed: null } },
  'rects-real': { rects: { noiseSeed: null } },
};
const only = process.env.ONLY ? process.env.ONLY.split(',') : Object.keys(variants);
for (const name of only) {
  const { app } = await launchApp({ persona: { platform: 'MacIntel', seed: 'consistency', extra: variants[name] } });
  try {
    await goto(app, 'https://pixelscan.net/fingerprint-check', 22000);
    const px = String(await evalInTab(app, 'document.body.innerText'));
    const ip = '';
    console.log(name.padEnd(10), '| pixelscan:', (px.match(/Your Browser Fingerprint is \w+/) || ['?'])[0], '/', (px.match(/(Masking detected|No masking detected)/i) || ['?'])[0], '| iphey:', (ip.match(/Looks\s+(\w+)/) || [, '?'])[1], '/', [...ip.matchAll(/Detected[^\n]*/g)].map((m) => m[0]).join('; ') || 'no signals');
  } finally { await app.close(); }
}
