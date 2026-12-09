#!/usr/bin/env node
/**
 * Summarises a run: success rate with a 95% Wilson interval, median steps, tokens,
 * cost (agent + judge, from the price table in constants.mjs) and wall time.
 *   node qa/agent-bench/report.mjs runs/<name> [--json]
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, isAbsolute, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { costOf } from './lib/models.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const Z95 = 1.96;
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));

/** Wilson score interval for k successes in n. */
function wilson(k, n) {
  if (!n) return [0, 0];
  const p = k / n;
  const z2 = Z95 * Z95;
  const mid = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (Z95 * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
}

const median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const money = (x) => (x == null ? 'n/a' : `$${x.toFixed(4)}`);
const pct = (x) => `${(100 * x).toFixed(1)}%`;

/** Every task of the run with its trajectory and grade (null when not yet graded). */
function rowsOf(runDir, config) {
  return readdirSync(runDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(runDir, d.name, 'trajectory.json')))
    .map((d) => {
      const traj = readJson(join(runDir, d.name, 'trajectory.json'));
      const gradeFile = join(runDir, d.name, 'grade.json');
      const grade = existsSync(gradeFile) ? readJson(gradeFile) : null;
      const agentCost = costOf(config.model, traj.tokens?.input, traj.tokens?.output);
      const judgeCost = grade ? costOf(config.judge, grade.judgeTokens?.input, grade.judgeTokens?.output) ?? 0 : 0;
      return { id: traj.task.id, traj, grade, agentCost, judgeCost };
    });
}

function main() {
  const arg = process.argv[2];
  if (!arg) throw new Error('usage: report.mjs runs/<name> [--json]');
  const runDir = isAbsolute(arg) ? arg : existsSync(arg) ? resolve(arg) : resolve(HERE, arg);
  const config = readJson(join(runDir, 'config.json'));
  const rows = rowsOf(runDir, config);
  const graded = rows.filter((r) => r.grade);
  const k = sum(graded.map((r) => r.grade.success));
  const [lo, hi] = wilson(k, graded.length);
  const summary = {
    bench: config.bench,
    split: config.split,
    model: config.model,
    judge: config.judge,
    taskSource: config.taskSource,
    commit: config.commit?.slice(0, 10) + (config.serverDirty ? ' (server/ had local changes)' : ''),
    planned: config.tasks?.length,
    driven: rows.length,
    graded: graded.length,
    success: k,
    successRate: graded.length ? k / graded.length : 0,
    ci95: [lo, hi],
    medianSteps: median(rows.map((r) => r.traj.stepCount)),
    timeouts: rows.filter((r) => /timed out/.test(r.traj.error || '')).length,
    errors: rows.filter((r) => r.traj.error && !/timed out/.test(r.traj.error)).length,
    tokensIn: sum(rows.map((r) => r.traj.tokens?.input || 0)),
    tokensOut: sum(rows.map((r) => r.traj.tokens?.output || 0)),
    agentCost: rows.some((r) => r.agentCost == null) ? null : sum(rows.map((r) => r.agentCost)),
    judgeCost: sum(rows.map((r) => r.judgeCost)),
    medianWallS: median(rows.map((r) => r.traj.wallMs / 1000)),
    totalWallS: sum(rows.map((r) => r.traj.wallMs / 1000)),
  };
  if (process.argv.includes('--json')) return console.log(JSON.stringify({ summary, rows }, null, 1));
  print(summary, rows, config);
}

/** The human-readable report. */
function print(s, rows, config) {
  console.log(`# ${s.bench} / ${s.split} / ${s.model}`);
  console.log(`judge ${s.judge}, tasks from ${s.taskSource || 'n/a'}, commit ${s.commit}`);
  console.log(
    `CHAT_MAX_ITERATIONS=${config.CHAT_MAX_ITERATIONS} page format=${config.pageFormat} timeout=${config.timeoutMin}min`,
  );
  console.log('');
  console.log('| task | result | steps | tokens in/out | agent cost | wall s | note |');
  console.log('|---|---|---:|---:|---:|---:|---|');
  for (const r of rows) {
    const res = r.grade ? (r.grade.success ? 'pass' : 'fail') : 'ungraded';
    const t = r.traj.tokens || {};
    const note = (r.traj.error || r.grade?.details?.failure_reason || '').slice(0, 60).replace(/\|/g, '/');
    console.log(
      `| ${r.id} | ${res} | ${r.traj.stepCount} | ${t.input || 0}/${t.output || 0} | ${money(r.agentCost)} | ${(r.traj.wallMs / 1000).toFixed(0)} | ${note} |`,
    );
  }
  console.log('');
  console.log(`success: ${s.success}/${s.graded} = ${pct(s.successRate)}  (95% CI ${pct(s.ci95[0])} to ${pct(s.ci95[1])})`);
  console.log(`driven ${s.driven}/${s.planned} planned; timeouts ${s.timeouts}; agent errors ${s.errors}`);
  console.log(`median steps: ${s.medianSteps}`);
  console.log(`tokens: ${s.tokensIn} in, ${s.tokensOut} out (${Math.round(s.tokensIn / (s.driven || 1))} in per task)`);
  const perTask = s.agentCost == null ? 'n/a' : money(s.agentCost / (s.driven || 1));
  console.log(`cost: agent ${money(s.agentCost)} (${perTask}/task), judge ${money(s.judgeCost)}`);
  console.log(`wall time: median ${s.medianWallS.toFixed(0)}s per task, ${(s.totalWallS / 60).toFixed(1)} min summed`);
}

try {
  main();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
