/** Per-step timing and page-reader size for Oya on sites both browsers pass: navigate, analyze, screenshot, 2 reps. */
import { writeFile } from 'node:fs/promises';
import { startClean, stopClean, command } from './clean.mjs';
const SITES = JSON.parse(process.env.SITES);
const t0 = Date.now(); const stack = await startClean('MacIntel'); const startup = Date.now() - t0;
const rows = [];
try {
  for (let rep = 0; rep < 2; rep++) for (const [name, url] of SITES) {
    let t = Date.now(); await command(stack.browserId, 'navigate', { url }); const nav = Date.now() - t;
    await new Promise((r) => setTimeout(r, 3000));
    t = Date.now(); const a = await command(stack.browserId, 'analyze', {}); const read = Date.now() - t;
    t = Date.now(); await command(stack.browserId, 'screenshot'); const shot = Date.now() - t;
    const md = String(a.data?.markdown || '');
    rows.push({ rep, name, nav, read, shot, chars: md.length, elements: a.data?.elements?.length || 0 });
    console.log(rep, name, nav, read, shot, md.length);
    await command(stack.browserId, 'navigate', { url: 'about:blank' });
  }
} finally { await writeFile('results-vs-camoufox/speed-oya.json', JSON.stringify({ startup, rows }, null, 2)); await stopClean(stack); }
