/**
 * The head-to-head: another agent framework on the same tasks, the same model and
 * the same judge as `run.mjs`, so the two numbers can be put side by side.
 * Today one competitor is wired: browser-use, driving a real local Chrome the way
 * its own benchmark runs it (competitors/browser_use_task.py).
 *
 * Usage:
 *   node qa/agent-bench/compete.mjs --bench online-mind2web --split train --limit 8 \
 *     --model gemini-3.8-flash --python <venv>/bin/python --out runs/bu-flash
 *
 * It writes the same trajectory.json and grade.json per task as a run of ours, so
 * `report.mjs` summarises either.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { hostname } from 'node:os';
import * as onlineMind2Web from './benches/online-mind2web.mjs';
import * as buBench from './benches/bu-bench.mjs';
import { tasksIn } from './lib/split.mjs';
import { modelConfig } from './lib/models.mjs';
import { CHROME_BIN, DEFAULTS } from './constants.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const BENCHES = { 'online-mind2web': onlineMind2Web, 'bu-bench': buBench };
/** Where the runner prints its trajectory, past whatever the framework logged. */
const MARKER = '<<<TRAJECTORY>>>';
/** The variable each provider's client reads its key from. */
const KEY_ENV = { openai: 'OPENAI_API_KEY', gemini: 'GEMINI_API_KEY', anthropic: 'ANTHROPIC_API_KEY' };

const { values: flags } = parseArgs({
  options: {
    bench: { type: 'string', default: 'online-mind2web' },
    split: { type: 'string', default: DEFAULTS.split },
    limit: { type: 'string' },
    ids: { type: 'string' },
    model: { type: 'string' },
    judge: { type: 'string', default: DEFAULTS.judge },
    python: { type: 'string' },
    out: { type: 'string' },
    'max-steps': { type: 'string', default: String(DEFAULTS.maxIterations) },
    'timeout-min': { type: 'string', default: String(DEFAULTS.timeoutMin) },
  },
});

const dirName = (id) => String(id).replace(/[^\w.-]/g, '_');
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));
const writeJson = (f, v) => writeFileSync(f, JSON.stringify(v, null, 1));

/** Runs the framework's runner for one task and answers what it printed. */
function runPython(task, bench, dir) {
  const args = [
    join(HERE, 'competitors/browser_use_task.py'),
    '--task', bench.prompt(task),
    '--model', flags.model,
    '--dir', dir,
    '--max-steps', flags['max-steps'],
    '--chrome', CHROME_BIN,
  ];
  const url = bench.startUrl(task);
  if (url) args.push('--start-url', url);
  // The key the harness resolved for this model, under the name the framework reads,
  // so a file that holds another provider's key under OPENAI_API_KEY cannot be sent.
  const env = { ...process.env, [KEY_ENV[modelConfig(flags.model).llm_provider]]: modelConfig(flags.model).apiKey };
  return collect(spawn(flags.python, args, { cwd: HERE, env }));
}

/** The runner's output: its trajectory line, or the error it died with. */
function collect(proc) {
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    proc.stdout.on('data', (c) => (out += c));
    proc.stderr.on('data', (c) => (err += c));
    const timer = setTimeout(() => proc.kill('SIGKILL'), Number(flags['timeout-min']) * 60_000);
    proc.once('exit', () => {
      clearTimeout(timer);
      const line = out.split('\n').find((l) => l.startsWith(MARKER));
      resolve(line ? JSON.parse(line.slice(MARKER.length)) : { error: err.trim().slice(-400) || 'no trajectory' });
    });
  });
}

/** One task: run it unless it is already graded, then grade it with the same judge. */
async function oneTask(ctx, task) {
  const dir = join(ctx.out, dirName(task.id));
  const trajFile = join(dir, 'trajectory.json');
  if (existsSync(join(dir, 'grade.json'))) return console.log(`= ${task.id} already graded`);
  let traj = existsSync(trajFile) ? readJson(trajFile) : null;
  if (!traj) {
    console.log(`> ${task.id} ${task.task.slice(0, 90)}`);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    traj = { task, prompt: ctx.bench.prompt(task), framework: 'browser-use', ...(await runPython(task, ctx.bench, dir)) };
    writeJson(trajFile, traj);
  }
  await grade(ctx, traj, dir, task);
}

/** Grades one trajectory and prints its line. */
async function grade(ctx, traj, dir, task) {
  const g = await ctx.bench.grade(ctx, traj, dir).catch((err) => ({ gradeError: err.message }));
  if (g.gradeError) return console.log(`! ${task.id} grading failed: ${g.gradeError}`);
  writeJson(join(dir, 'grade.json'), { ...g, gradedAt: new Date().toISOString() });
  console.log(`${g.success ? '✓' : '✗'} ${task.id} steps=${traj.stepCount ?? 0} ${((traj.wallMs || 0) / 1000).toFixed(0)}s ${traj.error || ''}`);
}

/** What the run was, written beside its tasks. */
const config = (model, judge) => ({
  framework: 'browser-use (local Chrome, use_vision)',
  bench: flags.bench,
  split: flags.split,
  limit: flags.limit ? Number(flags.limit) : null,
  model: model.model,
  judge: judge.model,
  maxSteps: Number(flags['max-steps']),
  timeoutMin: Number(flags['timeout-min']),
  browser: 'headful Google Chrome, launched by browser-use',
  host: hostname(),
});

/** Loads the tasks, runs them one at a time, and writes the run's config. */
async function main() {
  if (!flags.model || !flags.out || !flags.python) throw new Error('--model, --python and --out are required');
  if (!Object.hasOwn(BENCHES, flags.bench)) throw new Error(`--bench is one of ${Object.keys(BENCHES).join(', ')}`);
  const bench = BENCHES[flags.bench];
  const model = modelConfig(flags.model);
  const judge = modelConfig(flags.judge);
  const out = isAbsolute(flags.out) ? flags.out : join(HERE, flags.out);
  mkdirSync(out, { recursive: true });
  writeJson(join(out, 'config.json'), config(model, judge));
  const all = await bench.load();
  const chosen = flags.ids ? all.filter((t) => flags.ids.split(',').includes(t.id)) : tasksIn(flags.bench, all, flags.split);
  const tasks = flags.limit ? chosen.slice(0, Number(flags.limit)) : chosen;
  console.log(`${flags.bench} ${flags.split}: ${tasks.length} tasks, browser-use, ${flags.model}, out ${out}`);
  const ctx = { bench, model, judge, out };
  for (const task of tasks) await oneTask(ctx, task).catch((err) => console.log(`! ${task.id} ${err.message}`));
  console.log(`done. node qa/agent-bench/report.mjs ${out}`);
}

await main();
