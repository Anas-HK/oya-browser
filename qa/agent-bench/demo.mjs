/**
 * One prompt, one browser, printed as it goes: the rehearsal rig for a demo.
 * It starts a local server, opens the browser kind you name, sends the prompt to
 * the agent and prints the report, the tool calls and what each cost, so a demo
 * can be run end to end before anyone records it.
 *
 * Usage:
 *   node qa/agent-bench/demo.mjs --browser oya --prompt "..." [--model gemini-3.8-flash]
 *   node qa/agent-bench/demo.mjs --browser oya --file prompts/am-i-human.txt
 */
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Stack } from './lib/stack.mjs';
import { modelConfig } from './lib/models.mjs';
import { DEFAULTS, SERVER_PORT } from './constants.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
/** How long the agent gets before the demo gives up on it. */
const RUN_TIMEOUT_MIN = 15;

const { values: flags } = parseArgs({
  options: {
    prompt: { type: 'string' },
    file: { type: 'string' },
    browser: { type: 'string', default: 'oya' },
    model: { type: 'string', default: 'gemini-3.8-flash' },
    'max-steps': { type: 'string', default: String(DEFAULTS.maxIterations) },
    port: { type: 'string', default: String(SERVER_PORT) },
    keep: { type: 'boolean', default: false },
  },
});

/** The task text, from the flag or the file. */
function taskText() {
  if (flags.prompt) return flags.prompt;
  if (!flags.file) throw new Error('give --prompt "..." or --file <path>');
  return readFileSync(isAbsolute(flags.file) ? flags.file : join(HERE, flags.file), 'utf8').trim();
}

/** Opens the browser this demo drives. */
async function openBrowser(stack, key) {
  if (flags.browser === 'oya') {
    const app = await stack.launchOya(0, key);
    return { id: app.id, close: () => stack.closeOya(app) };
  }
  const chrome = await stack.launchChrome(0);
  return { id: await stack.attach(key, chrome), close: () => stack.closeChrome(chrome) };
}

/** Prints each tool call as the server logs it (one event per browser), so the run can be watched. */
function watch(stack, browserId) {
  stack.events.on(browserId, (step) => {
    console.log(`  · ${step.name} ${String(step.args).slice(0, 80)} -> ${String(step.result).slice(0, 70)}`);
  });
}

/** Runs the prompt and prints the report. */
async function main() {
  const task = taskText();
  const model = modelConfig(flags.model);
  const stack = await Stack.start({
    port: Number(flags.port),
    keyCount: 1,
    maxIterations: Number(flags['max-steps']),
    logFile: { write: () => {}, end: () => {} },
  });
  const key = stack.keys[0];
  let browser;
  try {
    await stack.configure(key, model);
    browser = await openBrowser(stack, key);
    watch(stack, browser.id);
    console.log(`\n${flags.browser} browser ${browser.id}, ${flags.model}\n${task}\n`);
    const started = Date.now();
    const body = { messages: [{ role: 'user', content: task }] };
    const answer = await stack.api(key, 'POST', `/browsers/${browser.id}/chat`, body, AbortSignal.timeout(RUN_TIMEOUT_MIN * 60_000));
    const tokens = await stack.tokens(key);
    console.log(`\n${answer.text}\n`);
    console.log(
      `${answer.toolCalls?.length ?? 0} tool calls · ${Math.round((Date.now() - started) / 1000)}s · ` +
        `${tokens.input.toLocaleString()} input tokens · replayable as a playbook: ${answer.replayable ? 'yes' : 'no'}`,
    );
  } finally {
    if (!flags.keep) await browser?.close().catch(() => {});
    await stack.close();
  }
}

await main();
