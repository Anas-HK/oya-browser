/**
 * Two runs of the same tasks, side by side: who finished what, and what each
 * spent getting there. Reads the trajectories and grades `run.mjs` and
 * `compete.mjs` write, so it compares any two runs of the same task list.
 *
 * Usage: node qa/agent-bench/compare.mjs runs/<a> runs/<b>
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
/** How wide the task column is printed. */
const TASK_WIDTH = 46;

/** Every graded task of a run, by id. */
function load(dir) {
  const out = {};
  for (const id of readdirSync(dir)) {
    const grade = join(dir, id, 'grade.json');
    if (!existsSync(grade)) continue;
    const traj = JSON.parse(readFileSync(join(dir, id, 'trajectory.json'), 'utf8'));
    out[id] = {
      ok: !!JSON.parse(readFileSync(grade, 'utf8')).success,
      steps: traj.stepCount || 0,
      seconds: Math.round((traj.wallMs || 0) / 1000),
      tokens: traj.tokens?.input || 0,
      task: traj.task?.task || id,
    };
  }
  return out;
}

/** A run's name, as the table heads its columns. */
const nameOf = (dir) => basename(dir) || dir;

/** The totals of the tasks both runs graded. */
function totals(rows, side) {
  const t = { pass: 0, steps: 0, seconds: 0, tokens: 0 };
  for (const r of rows) {
    t.pass += r[side].ok ? 1 : 0;
    t.steps += r[side].steps;
    t.seconds += r[side].seconds;
    t.tokens += r[side].tokens;
  }
  return t;
}

/** One line per task: the result each run reached and what it cost. */
function taskLines(rows, names) {
  const mark = (r) => (r.ok ? 'pass' : 'FAIL');
  const head = `| ${'task'.padEnd(TASK_WIDTH)} | ${names[0].padEnd(10)} | steps | ${names[1].padEnd(12)} | steps |`;
  const rule = `|${'-'.repeat(TASK_WIDTH + 2)}|${'-'.repeat(12)}|-------|${'-'.repeat(14)}|-------|`;
  const body = rows.map(
    (r) =>
      `| ${r.task.slice(0, TASK_WIDTH).padEnd(TASK_WIDTH)} | ${mark(r.a).padEnd(10)} | ${String(r.a.steps).padStart(5)} |` +
      ` ${mark(r.b).padEnd(12)} | ${String(r.b.steps).padStart(5)} |`,
  );
  return [head, rule, ...body].join('\n');
}

/** The summary under the table: success, and what each run spent. */
function summary(rows, names) {
  const a = totals(rows, 'a');
  const b = totals(rows, 'b');
  const n = rows.length;
  const both = rows.filter((r) => r.a.ok && r.b.ok).length;
  const m = (v) => `${(v / 1e6).toFixed(1)}M`;
  return [
    '',
    `tasks compared: ${n}`,
    `${names[0]}: ${a.pass}/${n} passed, ${(a.steps / n).toFixed(1)} steps/task, ${m(a.tokens)} input tokens, ${(a.seconds / 60).toFixed(0)} min`,
    `${names[1]}: ${b.pass}/${n} passed, ${(b.steps / n).toFixed(1)} steps/task, ${m(b.tokens)} input tokens, ${(b.seconds / 60).toFixed(0)} min`,
    `both passed ${both} · only ${names[0]} ${rows.filter((r) => r.a.ok && !r.b.ok).length}` +
      ` · only ${names[1]} ${rows.filter((r) => !r.a.ok && r.b.ok).length}` +
      ` · neither ${rows.filter((r) => !r.a.ok && !r.b.ok).length}`,
    `tokens: ${names[0]} spends ${(a.tokens / Math.max(b.tokens, 1)).toFixed(2)}x ${names[1]}`,
  ].join('\n');
}

const dirs = process.argv.slice(2).map((d) => (isAbsolute(d) ? d : join(HERE, d)));
if (dirs.length !== 2) throw new Error('give two run directories');
const [A, B] = dirs.map(load);
const rows = Object.keys(A)
  .filter((id) => B[id])
  .map((id) => ({ id, task: A[id].task, a: A[id], b: B[id] }));
if (!rows.length) throw new Error('the two runs share no graded task');
const names = dirs.map(nameOf);
console.log(taskLines(rows, names));
console.log(summary(rows, names));
