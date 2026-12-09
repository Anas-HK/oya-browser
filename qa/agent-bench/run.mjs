#!/usr/bin/env node
/**
 * Runs benchmark tasks through Oya's real agent loop (POST /api/browsers/:id/chat on a
 * local server) against headful Chrome, saves each trajectory, and grades it.
 *
 *   node qa/agent-bench/run.mjs --bench online-mind2web --split train --limit 30 \
 *     --model gemini-3.8-flash --out runs/<name> [--concurrency 2] [--timeout-min 15]
 *     [--max-iterations 60] [--judge gemini-3.8-flash] [--page-format markdown] [--ids a,b]
 *
 * Resume: a task with grade.json is skipped; one with trajectory.json is only graded.
 * `--out` is relative to qa/agent-bench/ unless absolute.
 */
import { parseArgs } from 'node:util';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, createWriteStream } from 'node:fs';
import { join, dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { hostname } from 'node:os';
import { Stack } from './lib/stack.mjs';
import { modelConfig, judgeConfig } from './lib/models.mjs';
import { tasksIn } from './lib/split.mjs';
import { DEFAULTS, SERVER_PORT } from './constants.mjs';
import * as onlineMind2Web from './benches/online-mind2web.mjs';
import * as buBench from './benches/bu-bench.mjs';
import * as webarenaVerified from './benches/webarena-verified.mjs';
import * as injection from './benches/injection.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const BENCHES = {
  'online-mind2web': onlineMind2Web,
  'bu-bench': buBench,
  'webarena-verified': webarenaVerified,
  injection,
};

const { values: flags } = parseArgs({
  options: {
    bench: { type: 'string' },
    split: { type: 'string', default: DEFAULTS.split },
    limit: { type: 'string' },
    ids: { type: 'string' },
    model: { type: 'string' },
    judge: { type: 'string', default: DEFAULTS.judge },
    out: { type: 'string' },
    concurrency: { type: 'string', default: String(DEFAULTS.concurrency) },
    'timeout-min': { type: 'string', default: String(DEFAULTS.timeoutMin) },
    'max-iterations': { type: 'string', default: String(DEFAULTS.maxIterations) },
    'page-format': { type: 'string' },
    browser: { type: 'string', default: DEFAULTS.browser },
    port: { type: 'string', default: String(SERVER_PORT) },
  },
});

/** What each --browser value drives, as the run records it. */
const BROWSERS = {
  chrome: 'headful Google Chrome, cdp provider, fresh profile per task',
  oya: 'the Oya desktop app (Electron), fresh profile and persona per task',
};

/** A task id as a directory name. */
const dirName = (id) => String(id).replace(/[^\w.-]/g, '_');
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));
const writeJson = (f, v) => writeFileSync(f, JSON.stringify(v, null, 1));

/** The commit the server under test was built from, and whether server/ had local changes. */
function gitState() {
  const git = (cmd) => execSync(`git ${cmd}`, { cwd: HERE }).toString().trim();
  return { commit: git('rev-parse HEAD'), serverDirty: git('status --porcelain -- ../../server').length > 0 };
}

/** The run's config, as written to config.json; a resumed run must match what is there. */
function runConfig(model, judge) {
  return {
    bench: flags.bench,
    split: flags.split,
    limit: flags.limit ? Number(flags.limit) : null,
    ids: flags.ids || null,
    model: model.model,
    llmProvider: model.llm_provider,
    baseUrlHost: new URL(model.baseUrl).host,
    judge: flags.bench === 'webarena-verified' ? 'official evaluator' : judge.model,
    judgeBaseUrlHost: flags.bench === 'webarena-verified' ? null : new URL(judge.baseUrl).host,
    CHAT_MAX_ITERATIONS: Number(flags['max-iterations']),
    pageFormat: flags['page-format'] || 'browser default (markdown)',
    timeoutMin: Number(flags['timeout-min']),
    concurrency: Number(flags.concurrency),
    browser: BROWSERS[flags.browser],
    ...gitState(),
    host: hostname(),
  };
}

/** Refuses to resume into a run made with another model, benchmark or loop limit. */
function checkResume(file, config) {
  if (!existsSync(file)) return;
  const old = readJson(file);
  for (const k of ['bench', 'model', 'CHAT_MAX_ITERATIONS', 'pageFormat'])
    if (old[k] !== config[k]) throw new Error(`${file} was run with ${k}=${old[k]}, not ${config[k]}: use another --out`);
}

/** The tasks this run covers. */
async function selectTasks(bench) {
  let tasks = tasksIn(bench.name, await bench.load(), flags.split);
  if (flags.ids) {
    const wanted = new Set(flags.ids.split(','));
    tasks = tasks.filter((t) => wanted.has(String(t.id)));
  }
  return flags.limit ? tasks.slice(0, Number(flags.limit)) : tasks;
}

/**
 * Watches one browser's agent steps: each logged tool call becomes a step, and a
 * screenshot is taken right after it (queued, so they never overlap).
 */
function recorder(stack, key, browserId, dir) {
  const steps = [];
  const screenshots = [];
  let queue = Promise.resolve();
  let n = 0;
  const shoot = (label) => {
    const file = `step-${String(n++).padStart(3, '0')}.jpg`;
    queue = queue.then(async () => {
      const r = await stack.command(key, browserId, 'screenshot', { format: 'jpeg' }).catch(() => null);
      const data = r?.data?.screenshot?.split(',')[1];
      if (!data) return;
      writeFileSync(join(dir, file), Buffer.from(data, 'base64'));
      screenshots.push(file);
      if (label) label.screenshot = file;
    });
  };
  const onStep = (e) => {
    const step = { i: steps.length + 1, ...e, at: Date.now() };
    steps.push(step);
    shoot(step);
  };
  stack.events.on(browserId, onStep);
  return {
    steps,
    screenshots,
    shoot,
    done: async () => {
      stack.events.off(browserId, onStep);
      await queue;
    },
  };
}

/** Token counters that survive the usage hour rolling over mid-task. */
function tokenMeter(stack, key) {
  let hour = null;
  let banked = { input: 0, output: 0 };
  let last = { input: 0, output: 0 };
  return async () => {
    const t = await stack.tokens(key).catch(() => null);
    if (!t) return { input: banked.input + last.input, output: banked.output + last.output };
    if (hour && t.hour !== hour) banked = { input: banked.input + last.input, output: banked.output + last.output };
    hour = t.hour;
    last = t;
    return { input: banked.input + t.input, output: banked.output + t.output };
  };
}

/** Asks the agent, within the task timeout; answers the chat result or the error. */
async function converse(stack, key, browserId, prompt, meter) {
  const timeoutMs = Number(flags['timeout-min']) * 60_000;
  const poll = setInterval(meter, 30_000);
  try {
    const body = { messages: [{ role: 'user', content: prompt }] };
    const answer = await stack.api(key, 'POST', `/browsers/${browserId}/chat`, body, AbortSignal.timeout(timeoutMs));
    if (answer.error) return { error: `chat: ${answer.error}` };
    return { answer };
  } catch (err) {
    return { error: err.name === 'TimeoutError' ? `timed out after ${flags['timeout-min']} min` : err.message };
  } finally {
    clearInterval(poll);
  }
}

/**
 * The browser this run drives: the Oya desktop app (a persona, the console and
 * network logs, the app's own recording), or a stock Chrome attached over CDP.
 * Both are what customers use, and a run says which it was.
 */
async function openBrowser(ctx, slot, index, task) {
  const { stack, bench, model } = ctx;
  const key = stack.keys[index];
  await stack.configure(key, model);
  if (ctx.browser === 'oya') {
    const app = await stack.launchOya(slot, key);
    await bench.prepare?.(task, app);
    return { app, browserId: app.id, close: () => stack.closeOya(app) };
  }
  const chrome = await stack.launchChrome(slot);
  await bench.prepare?.(task, chrome);
  return { chrome, browserId: await stack.attach(key, chrome), close: () => stack.closeChrome(chrome) };
}

/** Runs the agent on one task in a fresh browser; answers the trajectory. Setup failures are marked infraError. */
async function drive(ctx, slot, index, task, dir) {
  const { stack, bench } = ctx;
  const key = stack.keys[index];
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  let opened, browserId;
  try {
    opened = await openBrowser(ctx, slot, index, task);
    browserId = opened.browserId;
    const url = bench.startUrl(task);
    if (url) await stack.command(key, browserId, 'navigate', { url });
  } catch (err) {
    await opened?.close();
    return { task, infraError: `setup: ${err.message}` };
  }
  const rec = recorder(stack, key, browserId, dir);
  const meter = tokenMeter(stack, key);
  await meter();
  rec.shoot(null);
  const started = Date.now();
  const { answer, error } = await converse(stack, key, browserId, bench.prompt(task), meter);
  const wallMs = Date.now() - started;
  rec.shoot(null);
  await rec.done();
  const tokens = await meter();
  await stack.stop(key, browserId);
  await opened.close();
  return {
    task,
    prompt: bench.prompt(task),
    startUrl: bench.startUrl(task),
    browser: ctx.browser,
    browserId,
    answer: answer ? { text: answer.text, failed: answer.failed, replayable: answer.replayable } : null,
    toolCalls: answer?.toolCalls || null,
    steps: rec.steps,
    stepCount: answer?.toolCalls?.length ?? rec.steps.length,
    screenshots: rec.screenshots,
    tokens,
    wallMs,
    error: error || null,
  };
}

/** One task, resumable: skip when graded, grade when only driven, else drive then grade. */
async function runTask(ctx, slot, index, task) {
  const dir = join(ctx.out, dirName(task.id));
  const trajFile = join(dir, 'trajectory.json');
  const gradeFile = join(dir, 'grade.json');
  if (existsSync(gradeFile)) return console.log(`= ${task.id} already graded`);
  let traj = existsSync(trajFile) ? readJson(trajFile) : null;
  if (!traj) {
    console.log(`> ${task.id} [slot ${slot}] ${task.task.slice(0, 90)}`);
    traj = await drive(ctx, slot, index, task, dir);
    if (traj.infraError) return console.log(`! ${task.id} ${traj.infraError} (not saved; rerun retries it)`);
    writeJson(trajFile, traj);
  }
  const g = await ctx.bench.grade(ctx, traj, dir).catch((err) => ({ gradeError: err.message }));
  if (g.gradeError) return console.log(`! ${task.id} grading failed: ${g.gradeError} (rerun grades it)`);
  writeJson(gradeFile, { ...g, gradedAt: new Date().toISOString() });
  const s = (traj.wallMs / 1000).toFixed(0);
  console.log(`${g.success ? '✓' : '✗'} ${task.id} steps=${traj.stepCount} ${s}s ${traj.error || ''}`);
}

/** Runs the tasks `concurrency` at a time, one Chrome per slot. */
async function runAll(ctx, tasks) {
  let next = 0;
  const worker = async (slot) => {
    while (next < tasks.length) {
      const i = next++;
      await runTask(ctx, slot, i, tasks[i]).catch((err) => console.log(`! ${tasks[i].id} ${err.stack}`));
    }
  };
  await Promise.all(Array.from({ length: Math.min(ctx.concurrency, tasks.length) }, (_, s) => worker(s)));
}

async function main() {
  if (!Object.hasOwn(BENCHES, flags.bench || '')) throw new Error(`--bench is one of ${Object.keys(BENCHES).join(', ')}`);
  if (!Object.hasOwn(BROWSERS, flags.browser)) throw new Error(`--browser is one of ${Object.keys(BROWSERS).join(', ')}`);
  if (!flags.model || !flags.out) throw new Error('--model and --out are required');
  const bench = BENCHES[flags.bench];
  const model = modelConfig(flags.model);
  const judge = flags.bench === 'webarena-verified' ? null : judgeConfig(flags.judge);
  const out = isAbsolute(flags.out) ? flags.out : resolve(HERE, flags.out);
  mkdirSync(out, { recursive: true });
  const config = runConfig(model, judge || { model: null, baseUrl: 'http://none' });
  checkResume(join(out, 'config.json'), config);
  const tasks = await selectTasks(bench);
  writeJson(join(out, 'config.json'), { ...config, tasks: tasks.map((t) => t.id), taskSource: tasks[0]?.source });
  console.log(`${bench.name} ${flags.split}: ${tasks.length} tasks, ${model.model}, out ${out}`);
  const logFile = createWriteStream(join(out, 'server.log'), { flags: 'a' });
  const stack = await Stack.start({
    port: Number(flags.port),
    keyCount: Math.max(tasks.length, 1),
    maxIterations: config.CHAT_MAX_ITERATIONS,
    pageFormat: flags['page-format'],
    logFile,
  });
  const ctx = { stack, bench, model, judge, out, concurrency: config.concurrency, browser: flags.browser };
  const stopAll = () => stack.close().finally(() => process.exit(130));
  process.once('SIGINT', stopAll);
  try {
    await runAll(ctx, tasks);
  } finally {
    await stack.close();
    logFile.end();
  }
  console.log(`done. node qa/agent-bench/report.mjs ${out}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
