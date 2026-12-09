/**
 * Turns the matrix into one table: what each site's recording caught, and
 * whether replaying it did the same thing again.
 *
 * The number that matters is "unaimable": steps the recorder kept without a handle
 * that can find the element again. They used to replay as a click on the page body,
 * which is how a recording looks fine and replays nowhere; now they refuse outright.
 */

import { readFile, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
// Which round to report on; each round keeps its own folder so they can be compared.
const RESULTS = process.env.RESULTS ? resolve(process.cwd(), process.env.RESULTS) : resolve(HERE, 'results');
const SERVER = process.env.OYA_SERVER || 'http://localhost:3100';
const KEY = process.env.OYA_API_KEY;

/** The saved playbooks, by name. */
async function playbooks() {
  const res = await fetch(`${SERVER}/api/playbooks`, { headers: { authorization: `Bearer ${KEY}` } });
  const body = await res.json();
  return new Map((body.playbooks || []).map((p) => [p.name, p]));
}

/** One result file, or null when that leg never ran. */
async function read(file) {
  try {
    return JSON.parse(await readFile(resolve(RESULTS, file), 'utf8')).rows[0];
  } catch {
    return null;
  }
}

/** What the generated code says about how each step is aimed. */
function locators(code = '') {
  const lines = code.split('\n').map((l) => l.trim());
  const count = (re) => lines.filter((l) => re.test(l)).length;
  return {
    // A step the recorder could not aim now refuses to run rather than clicking the
    // page body, so the export says so in words.
    unaimable: count(/^throw new Error\("Cannot replay/),
    testId: count(/getByTestId/),
    role: count(/getByRole/),
    text: count(/getByText|getByLabel|getByPlaceholder/),
    css: count(/\.locator\("(?!body)/),
  };
}

/** Seconds, to one decimal. */
const secs = (ms) => (ms == null ? '—' : `${(ms / 1000).toFixed(1)}s`);

async function main() {
  const saved = await playbooks();
  // By its suffix, not by its first hyphen: "add-remove-record.json" is one case
  // called add-remove, and splitting on the hyphen dropped every case with one.
  const sites = [...new Set((await readdir(RESULTS)).map((f) => f.replace(/-(record|replay|case)\.json$/, '')))]
    .filter((name) => !name.endsWith('.json'))
    .sort();
  const rows = [];
  for (const site of sites) {
    const rec = await read(`${site}-record.json`);
    const rep = await read(`${site}-replay.json`);
    if (!rec) continue;
    const loc = locators(saved.get(`${site}-recording`)?.code);
    rows.push({ site, rec, rep, loc });
  }

  console.log('| Site | Recorded | Unaimable | testId | role | text | css | Record | Replay | Replay outcome |');
  console.log('|:--|--:|--:|--:|--:|--:|--:|--:|--:|:--|');
  for (const { site, rec, rep, loc } of rows) {
    console.log(
      `| ${site} | ${rec.steps ?? '—'} | ${loc.unaimable} | ${loc.testId} | ${loc.role} | ${loc.text} | ${loc.css} | ` +
        `${secs(rec.ms)} | ${secs(rep?.ms)} | ${rep?.outcome ?? 'not run'} |`,
    );
  }
  console.log('\n## What stopped each replay');
  for (const { site, rec, rep } of rows) {
    const note = rep && rep.outcome !== `replayed ${rec.steps}/${rec.steps} steps` ? String(rep.result || '').slice(0, 220) : '';
    if (note) console.log(`\n**${site}** — ${note}`);
    if (/^FAILED/.test(String(rec.result))) console.log(`\n**${site}** (recording) — ${String(rec.result).slice(0, 220)}`);
  }
}

await main();
