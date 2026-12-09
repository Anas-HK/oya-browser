/**
 * The browser comparison: the same page, opened by each kind of browser, scored
 * the same way. It answers the question an agent benchmark cannot, because every
 * agent fails on a page it is never allowed to see: which browser gets in.
 *
 * Three kinds:
 *   oya     the Oya desktop app, on a persona (fingerprint, cookie jar, proxy)
 *   chrome  a stock headful Chrome, attached over CDP (what most agents drive)
 *   steel   Steel's browser (ghcr.io/steel-dev/steel-browser-api), over its CDP socket
 *
 * Two kinds of page, from qa/hard-sites/cases-a.json:
 *   detector  a fingerprint or bot test; its own verdict is read off the page
 *   protected a real site behind a bot wall; blocked or through, from what it served
 *
 * Usage:
 *   docker run -d --rm --name steel-bench -p 3010:3000 ghcr.io/steel-dev/steel-browser-api:latest
 *   node qa/agent-bench/stealth.mjs --browsers oya,chrome,steel --out runs/stealth
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Stack } from './lib/stack.mjs';
import { SERVER_PORT } from './constants.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const CASES = join(HERE, '../hard-sites/cases-a.json');
/** How long a page gets to load before it is read anyway. */
const NAVIGATE_MS = 90_000;
/** What a case waits after load when it names no wait of its own. */
const DEFAULT_WAIT_MS = 5_000;
/** How much of the page's text is kept for the record. */
const TEXT_KEPT = 4_000;

/** The words a bot wall puts on the page it serves instead of the site. */
const BLOCKED =
  /(access denied|are you a robot|verify (you are|that you are) (a )?human|unusual traffic|automated traffic|press (and|&) hold|checking (your|if the site)|attention required|captcha|blocked|forbidden|not a robot|enable javascript|bot detected|request unsuccessful|pardon our interruption|just a moment|one more step|why have i been blocked|ray id)/i;

const { values: flags } = parseArgs({
  options: {
    browsers: { type: 'string', default: 'oya,chrome,steel' },
    steel: { type: 'string', default: 'ws://127.0.0.1:3010/' },
    cases: { type: 'string' },
    only: { type: 'string' },
    out: { type: 'string', default: 'runs/stealth' },
    slot: { type: 'string', default: '3' },
    port: { type: 'string', default: String(SERVER_PORT) },
  },
});

/** Opens one browser of a kind and answers how to drive and close it. */
async function open(stack, kind, key) {
  const slot = Number(flags.slot);
  if (kind === 'oya') {
    const app = await stack.launchOya(slot, key);
    return { id: app.id, close: () => stack.closeOya(app) };
  }
  if (kind === 'chrome') {
    const chrome = await stack.launchChrome(slot);
    return { id: await stack.attach(key, chrome), close: () => stack.closeChrome(chrome) };
  }
  const r = await stack.api(key, 'POST', '/browsers/start', { provider: 'cdp', wsUrl: flags.steel });
  return { id: r.id, close: () => stack.stop(key, r.id) };
}

/** The page's own words after it settled, and a screenshot beside them. */
async function readPage(stack, key, id, test, dir) {
  await stack.command(key, id, 'navigate', { url: test.url }).catch(() => {});
  await new Promise((r) => setTimeout(r, test.waitMs || DEFAULT_WAIT_MS));
  const shot = await stack.command(key, id, 'screenshot', {}).catch(() => ({}));
  const page = await stack.command(key, id, 'analyze', {}).catch(() => ({}));
  const image = shot?.data?.screenshot;
  if (image) writeFileSync(join(dir, `${test.name}.jpg`), Buffer.from(image.split(',').pop(), 'base64'));
  return String(page?.data?.markdown || '').slice(0, TEXT_KEPT);
}

/** What the page says about this browser: the detector's verdict, or whether a wall stood in the way. */
function verdictOf(test, text) {
  // A detector page is meant to talk about bots, so the wall words mean nothing
  // there: only its own verdict counts. `blocked` is a fact about real sites.
  if (test.kind === 'protected') {
    const blocked = BLOCKED.test(text);
    return { blocked, note: blocked ? (BLOCKED.exec(text) || [''])[0] : 'served' };
  }
  const found = test.match ? new RegExp(test.match, 'i').exec(text) : null;
  return { blocked: false, note: found ? found[0].trim().slice(0, 80) : text ? '(no verdict on the page)' : '(no page)' };
}

/** Runs every case in one browser. */
async function runKind(stack, key, kind, tests, out) {
  const dir = join(out, kind);
  mkdirSync(dir, { recursive: true });
  const browser = await open(stack, kind, key);
  const rows = [];
  try {
    for (const test of tests) {
      const text = await readPage(stack, key, browser.id, test, dir).catch((err) => `(${err.message})`);
      const row = { name: test.name, kind: test.kind, ...verdictOf(test, text), chars: text.length };
      console.log(`${kind} ${test.name}: ${row.blocked ? 'BLOCKED' : 'ok'} ${row.note}`);
      rows.push(row);
    }
  } finally {
    await browser.close().catch(() => {});
  }
  return rows;
}

/** The comparison as a table: one row per page, one column per browser. */
function table(kinds, results) {
  const names = results[kinds[0]].map((r) => r.name);
  const head = `| page | kind | ${kinds.join(' | ')} |`;
  const rule = `|---|---|${kinds.map(() => '---').join('|')}|`;
  const lines = names.map((name, i) => {
    const cells = kinds.map((k) => {
      const r = results[k][i];
      return `${r.blocked ? '**blocked**' : 'ok'} ${r.note ? `(${r.note})` : ''}`.trim();
    });
    return `| ${name} | ${results[kinds[0]][i].kind} | ${cells.join(' | ')} |`;
  });
  const blocked = kinds.map((k) => `${k}: ${results[k].filter((r) => r.blocked).length} blocked of ${names.length}`);
  return [head, rule, ...lines, '', blocked.join('  |  ')].join('\n');
}

/** Starts the server, runs every browser over every page, and writes the results. */
async function main() {
  const tests = JSON.parse(readFileSync(flags.cases || CASES, 'utf8')).filter(
    (t) => !flags.only || flags.only.split(',').includes(t.name),
  );
  const kinds = flags.browsers.split(',');
  const out = isAbsolute(flags.out) ? flags.out : join(HERE, flags.out);
  mkdirSync(out, { recursive: true });
  const logFile = { write: () => {}, end: () => {} };
  const stack = await Stack.start({ port: Number(flags.port), keyCount: 1, maxIterations: 1, logFile });
  const key = stack.keys[0];
  const results = {};
  try {
    for (const kind of kinds) results[kind] = await runKind(stack, key, kind, tests, out);
  } finally {
    await stack.close();
  }
  writeFileSync(join(out, 'results.json'), JSON.stringify({ kinds, tests: tests.length, results }, null, 1));
  const md = table(kinds, results);
  writeFileSync(join(out, 'results.md'), md + '\n');
  console.log(`\n${md}\n\nwritten to ${out}`);
}

await main();
