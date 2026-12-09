/**
 * Runs the prior-authorization prompt N times against one browser, timing each
 * run against the two-minute budget and saving each as a playbook so every run
 * is recorded, not just the last one.
 *
 * Prompt-driven on purpose: this is the proof of concept. No playbook is
 * authored by hand, and no portal API is called — the agent reads the page and
 * decides, which is the thing being demonstrated.
 *
 * Two passes:
 *   --record            one LLM run that reads the pages and is recorded as a
 *                       playbook. Slow by nature; no budget is applied.
 *   --playbook <name>   replays that recording per case, with no model in the
 *                       loop, and holds each run to the two-minute budget.
 *   --prompt <file>     a different flow's prompt, beside this one.
 *
 * Usage:
 *   OYA_API_KEY=... OYA_SERVER=http://localhost:3100 BROWSER_ID=... \
 *     node qa/availity-preauth/run-batch.mjs cases.json --record
 *     node qa/availity-preauth/run-batch.mjs cases.json --playbook preauth --runs 10
 */

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUDGET_MS, POLL_MS, RECORD_TIMEOUT_MS, REPLAY_TIMEOUT_MS } from './constants.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SERVER = process.env.OYA_SERVER || 'http://localhost:3100';
const KEY = process.env.OYA_API_KEY;
const BROWSER = process.env.BROWSER_ID;

/** One authenticated call to the server. */
async function api(path, init = {}) {
  const res = await fetch(`${SERVER}/api${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}`, ...init.headers },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} → ${res.status} ${body.error || ''}`);
  return body;
}

/**
 * Starts a run — the prompt when recording, the saved playbook when replaying.
 *
 * `secrets` are values a case must type but no recording may keep: they are sent
 * per run, and what the playbook stores is the placeholder.
 */
async function startRun(prompt, data, playbook, autoHeal = true, secrets) {
  const body = playbook ? { playbook, data, autoHeal } : { prompt, data, autoHeal };
  if (secrets) body.secrets = secrets;
  const run = await api(`/browsers/${BROWSER}/runs`, { method: 'POST', body: JSON.stringify(body) });
  return run.runId || run.id;
}

/** The statuses a run ends on; `needs_attention` ends it here because a run that
 * stops for a person is not a throughput result, and answering for them would
 * flatter the number. */
const OVER = new Set(['succeeded', 'failed', 'needs_attention']);

/** Polls a run to its end, or gives up at the run timeout. */
async function awaitRun(runId, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const run = await api(`/runs/${runId}`);
    if (OVER.has(run.status)) return run;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  return { status: 'timeout' };
}

/** Saves the run just finished, so each of the ten is recorded under its own name. */
async function saveRecording(name) {
  try {
    const saved = await api(`/browsers/${BROWSER}/playbooks`, { method: 'POST', body: JSON.stringify({ name }) });
    return { saved: name, steps: saved.steps ?? saved.playbook?.steps?.length ?? null };
  } catch (e) {
    return { saved: null, error: e.message };
  }
}

/** A run's own words. The agent answers as { text }, and String() on that reads "[object Object]". */
function said(run) {
  const result = run.result;
  if (typeof result === 'string') return result;
  return String(result?.text ?? result?.message ?? (result ? JSON.stringify(result) : '') ?? '') || String(run.error || '');
}

/**
 * How the run ended, in its own terms. A replay has no words to offer — it
 * either ran its steps or it did not — so it is judged on those rather than on
 * a confirmation sentence only an agent would write.
 */
function outcome(run) {
  const text = said(run);
  if (/^FAILED:/m.test(text)) return 'failed-by-agent';
  // Parked runs all read "needs_attention"; what was asked for is the useful part.
  if (run.status === 'needs_attention') return `needs_attention: ${run.attention?.reason || 'unknown'}`;
  if (run.status !== 'succeeded') return run.status || 'unknown';
  const replay = run.result && typeof run.result === 'object' && run.result.total !== undefined;
  if (replay) return `replayed ${run.result.steps}/${run.result.total} steps`;
  return /confirmation|reference number|submitted/i.test(text) ? 'submitted' : 'ended-without-confirmation';
}

/**
 * One run, timed. A recording pass is saved as a playbook; a replay is not.
 *
 * A leg that cannot even reach the server — restarted underneath us, say — is
 * reported as a failed leg rather than taken as the end of the matrix: losing the
 * four legs after it costs a quarter of an hour.
 */
async function once(prompt, kase, index, playbook, autoHeal = true) {
  try {
    return await attempt(prompt, kase, index, playbook, autoHeal);
  } catch (e) {
    // A server that answered and said no is a different fact from a server that
    // was not there: the first is usually a missing recording, the second a restart.
    const said = String(e.message);
    const outcome = /→ \d{3}/.test(said) ? 'refused' : 'unreachable';
    return { run: index + 1, case: kase.id ?? `case-${index + 1}`, ms: 0, withinBudget: false, outcome, result: said.slice(0, 200) };
  }
}

/**
 * Values a case still needs before it may be run at all.
 *
 * A portal case ships with `FILL_ME` where the patient and provider details go, so
 * that nobody's real identifiers sit in a file by default. Starting a run with those
 * still in place types the word FILL_ME into a live payer's form, which is both
 * useless and rude, so the leg refuses instead.
 */
const unfilled = (kase) =>
  Object.entries(kase.data || {})
    .filter(([, v]) => String(v) === 'FILL_ME')
    .map(([k]) => k);

/** The run itself. */
async function attempt(prompt, kase, index, playbook, autoHeal = true) {
  const missing = unfilled(kase);
  if (missing.length)
    return {
      run: index + 1,
      case: kase.id ?? `case-${index + 1}`,
      ms: 0,
      withinBudget: false,
      outcome: 'not-run: values still to fill',
      result: missing.join(', '),
    };
  const started = Date.now();
  const runId = await startRun(prompt, kase.data || {}, playbook, autoHeal, kase.secrets);
  const run = await awaitRun(runId, playbook ? REPLAY_TIMEOUT_MS : RECORD_TIMEOUT_MS);
  const ms = Date.now() - started;
  const recording = playbook ? {} : await saveRecording(`${kase.id ?? 'case'}-recording`);
  const ended = outcome(run);
  // A run that stopped for a person or failed leaves the page that stopped it.
  const scene = /needs_attention|failed|timeout/.test(ended) ? await Promise.resolve().then(() => sceneOfFailure(started)).catch(() => '') : '';
  return {
    run: index + 1,
    case: kase.id ?? `case-${index + 1}`,
    ms,
    // Only a replay is held to the promise; the recording pass is allowed its time.
    withinBudget: playbook ? ms <= BUDGET_MS : null,
    outcome: ended,
    result: said(run).slice(0, 400),
    ...(scene ? { scene } : {}),
    ...recording,
  };
}

/**
 * What the page looked like when a run stopped badly.
 *
 * "needs_attention" names the checkpoint that parked the run, not what it saw: a
 * CAPTCHA, an interstitial and a sign-in wall all park it the same way. The browser
 * can be asked where it ended up and which requests the site refused, so it is.
 */
async function sceneOfFailure(since) {
  const ask = async (action, params = {}) => {
    const res = await fetch(`${SERVER}/api/browsers/${BROWSER}/command`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
      body: JSON.stringify({ action, params }),
    });
    return res.ok ? (await res.json()).data : null;
  };
  const tabs = (await ask('list_tabs'))?.tabs || [];
  // Only this run's: the browser keeps a rolling buffer, and the previous leg's
  // refused adverts read as evidence about this one.
  const all = (await ask('read_network', { failedOnly: true, limit: 50 }))?.requests || [];
  const failed = all.filter((q) => !since || !q.at || q.at >= since).slice(-5);
  const where = tabs.map((t) => `${t.title} — ${t.url}`).join(' | ').slice(0, 300);
  const refused = failed.map((q) => `${q.status ?? q.error} ${q.url}`).join(' | ').slice(0, 300);
  return [where && `at: ${where}`, refused && `refused: ${refused}`].filter(Boolean).join('\n');
}

/** The summary line the promise is judged on. */
function summarize(rows) {
  const times = rows.map((r) => r.ms).sort((a, b) => a - b);
  const within = rows.filter((r) => r.withinBudget === true).length;
  const submitted = rows.filter((r) => r.outcome === 'submitted').length;
  return {
    runs: rows.length,
    submitted,
    withinBudget: within,
    medianMs: times[Math.floor(times.length / 2)] ?? null,
    slowestMs: times.at(-1) ?? null,
  };
}

async function main() {
  const [casesArg, ...rest] = process.argv.slice(2);
  if (!KEY || !BROWSER) throw new Error('OYA_API_KEY and BROWSER_ID are required');
  const runsWanted = Number(rest[rest.indexOf('--runs') + 1]) || 0;
  const playbook = rest.includes('--playbook') ? rest[rest.indexOf('--playbook') + 1] : null;
  // With healing off a shortfall names the step that broke, which is what a
  // diagnosis needs; with it on the agent papers over the gap and says nothing.
  const autoHeal = !rest.includes('--no-heal');
  const promptArg = rest.includes('--prompt') ? rest[rest.indexOf('--prompt') + 1] : 'prompt.md';
  // A path with a separator is the caller's; a bare name is one of ours.
  const at = (name) => (name.includes('/') ? resolve(process.cwd(), name) : resolve(HERE, name));
  const prompt = await readFile(at(promptArg), 'utf8');
  const cases = JSON.parse(await readFile(at(casesArg || 'cases.json'), 'utf8'));
  const list = runsWanted ? Array.from({ length: runsWanted }, (_, i) => cases[i % cases.length]) : cases;

  const rows = [];
  for (const [index, kase] of list.entries()) {
    const row = await once(prompt, kase, index, playbook, autoHeal);
    rows.push(row);
    const verdict = /^not-run/.test(row.outcome)
      ? '—'
      : row.withinBudget === null
        ? '(recording pass, no budget)'
        : row.withinBudget
          ? '✓'
          : '✗ over budget';
    console.log(`run ${row.run}: ${(row.ms / 1000).toFixed(1)}s ${verdict} — ${row.outcome}${row.saved ? ` → saved ${row.saved}` : ''}`);
  }
  const summary = summarize(rows);
  const out = rest.includes('--out') ? resolve(process.cwd(), rest[rest.indexOf('--out') + 1]) : resolve(HERE, 'results.json');
  await writeFile(out, JSON.stringify({ summary, rows }, null, 2));
  console.log(`\n${summary.submitted}/${summary.runs} submitted, ${summary.withinBudget}/${summary.runs} within ${BUDGET_MS / 1000}s; median ${(summary.medianMs / 1000).toFixed(1)}s, slowest ${(summary.slowestMs / 1000).toFixed(1)}s`);
  process.exitCode = playbook && summary.withinBudget === summary.runs ? 0 : playbook ? 1 : 0;
}

await main();
