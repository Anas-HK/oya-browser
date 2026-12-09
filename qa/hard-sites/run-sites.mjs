/**
 * Track A: the real app on bot detectors and heavily protected sites, through
 * the clean harness (no test debugger on the tabs; commands over the server's
 * API, as an agent sends them). One app per persona platform; the tab is
 * blanked between legs so a challenge never leaks into the next one.
 *   node run-sites.mjs <cases.json> <outDir> [platform]
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { startClean, stopClean, command, screenshot } from './clean.mjs';

const [casesFile = 'cases-a.json', outDir = 'results-a', platform = 'MacIntel'] = process.argv.slice(2);
const cases = JSON.parse(await readFile(casesFile, 'utf8'));
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;

/** Words a block or challenge page uses. */
const BLOCKED = /access denied|just a moment|verify(ing)? (that )?you are (a )?human|are you a robot|unusual traffic|pardon our interruption|press (and|&) hold|attention required|request blocked|been blocked|whoa there|403 forbidden|enable javascript and cookies|checking your browser|captcha-delivery|px-captcha/i;

/** The page as the agent reads it. */
async function read(browserId) {
  const r = await command(browserId, 'analyze', {});
  return { title: r.data?.title || '', url: r.data?.url || '', text: String(r.data?.markdown || ''), elements: r.data?.elements?.length || 0 };
}

/** Blocked when it reads like a challenge; thin when there is almost nothing to read. */
function verdictOf(c, page) {
  if (c.kind === 'detector') return 'DETECTOR';
  const body = page.text.replace(/^---[\s\S]*?---/, '');
  if (BLOCKED.test(page.title) || BLOCKED.test(body.slice(0, 2500))) return 'BLOCKED';
  return body.length < 400 ? 'THIN' : 'OK';
}

await mkdir(outDir, { recursive: true });
const stack = await startClean(platform);
const results = [];
try {
  for (const c of cases.filter((x) => !only || only.includes(x.name))) {
    const leg = { name: c.name, kind: c.kind, vendor: c.vendor || '', platform };
    const started = Date.now();
    try {
      const nav = await command(stack.browserId, 'navigate', { url: c.url });
      if (!nav?.ok) leg.navError = String(nav?.error || '').slice(0, 160);
      await new Promise((r) => setTimeout(r, c.waitMs));
      const page = await read(stack.browserId);
      Object.assign(leg, { title: page.title.slice(0, 80), finalUrl: page.url.slice(0, 120), textLength: page.text.length, elements: page.elements });
      if (c.match) leg.signals = [...new Set([...page.text.matchAll(new RegExp(c.match, 'gi'))].map((m) => m[0].trim()))].slice(0, 10);
      leg.verdict = verdictOf(c, page);
      await screenshot(stack.browserId, `${outDir}/${platform}-${c.name}.png`);
      await writeFile(`${outDir}/${platform}-${c.name}.md`, page.text);
    } catch (e) {
      Object.assign(leg, { verdict: 'ERROR', error: String(e.message).slice(0, 200) });
    }
    leg.ms = Date.now() - started;
    results.push(leg);
    console.log(`${leg.verdict.padEnd(9)} ${c.name.padEnd(27)} ${(leg.signals?.join(' | ') || leg.title || leg.error || '').slice(0, 120)}`);
    await command(stack.browserId, 'navigate', { url: 'about:blank' }).catch(() => {});
    await new Promise((r) => setTimeout(r, 800));
  }
} finally {
  await writeFile(`${outDir}/${platform}.json`, JSON.stringify(results, null, 2));
  await stopClean(stack);
}
