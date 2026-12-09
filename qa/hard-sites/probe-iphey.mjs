/** What does iphey's "inconsistent browser fingerprint" object to? Server-style Mac persona, one change at a time. */
import { launchApp, goto, evalInTab } from './lib.mjs';
const gl = (renderer) => ({ webglChrome: true, webgl: { vendor: 'Google Inc. (Apple)', renderer, unmaskedVendor: 'Apple', unmaskedRenderer: 'Apple M2' } });
const OLD = 'ANGLE (Apple, Apple M2, OpenGL 4.1)';
const METAL = 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)';
const nav = (deviceMemory) => ({ navigator: { platform: 'MacIntel', hardwareConcurrency: 8, deviceMemory, maxTouchPoints: 0, languages: ['en-US', 'en'], vendor: 'Google Inc.' } });
const variants = {
  'server-like (OpenGL string, 4GB)': { ...gl(OLD), ...nav(4) },
  'metal string, 4GB': { ...gl(METAL), ...nav(4) },
  'OpenGL string, 8GB': { ...gl(OLD), ...nav(8) },
  'metal string, 8GB': { ...gl(METAL), ...nav(8) },
};
const only = process.env.ONLY ? process.env.ONLY.split('|') : Object.keys(variants);
for (const name of only) {
  const { app } = await launchApp({ persona: { platform: 'MacIntel', seed: 'consistency', extra: variants[name] } });
  try {
    await goto(app, 'https://iphey.com/', 18000);
    const ip = String(await evalInTab(app, 'document.body.innerText'));
    console.log(name.padEnd(34), '|', [...ip.matchAll(/Detected[^\n]*/g)].map((m) => m[0].replace(/Detected an? /, '').replace(/ \((\w+)\)/, '')).filter((x) => !/automated/.test(x)).join('; ') || 'CONSISTENT');
  } finally { await app.close(); }
}
