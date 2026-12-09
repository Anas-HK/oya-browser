/**
 * WebArena-Verified (ServiceNow/webarena-verified), answer-only retrieve tasks on the
 * local Magento sites (shopping :7770, shopping_admin :7780; the containers from
 * ~/Dev/oya/recorder-bench). These are the tasks one AgentResponseEvaluator scores from
 * the agent's JSON answer alone, so no real network trace is needed (a one-entry HAR is passed). Graded by the official evaluator via graders/wav_score.py.
 *
 * Login: the sites take an auto-login header. Before the agent attaches, the harness
 * opens the start page once with that header over raw CDP, which leaves a logged-in
 * session cookie in the task's fresh Chrome profile.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withPage } from '../lib/stack.mjs';

const WAV = process.env.WAV_DIR || join(homedir(), 'Dev/oya/recorder-bench/webarena-verified');
const DATASET = join(WAV, 'assets/dataset/webarena-verified.json');
const SCORER = join(dirname(fileURLToPath(import.meta.url)), '../graders/wav_score.py');
/**
 * The network trace handed to the evaluator. Answer-only tasks never read it, but the
 * evaluator refuses a HAR with no entries, so it holds one: the start page load.
 */
const harFor = (url) =>
  JSON.stringify({
    log: {
      version: '1.2',
      creator: { name: 'agent-bench', version: '1' },
      entries: [
        {
          startedDateTime: new Date().toISOString(),
          time: 0,
          request: { method: 'GET', url, httpVersion: 'HTTP/1.1', headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: 0 },
          response: { status: 200, statusText: 'OK', httpVersion: 'HTTP/1.1', headers: [], cookies: [], content: { size: 0, mimeType: 'text/html' }, redirectURL: '', headersSize: -1, bodySize: 0 },
          cache: {},
          timings: { send: 0, wait: 0, receive: 0 },
        },
      ],
    },
  });
const LOGIN_WAIT_MS = 60_000;

/** Placeholder -> local origin and its auto-login header (format-bench server.cjs SITES). */
const SITES = {
  __SHOPPING_ADMIN__: { origin: 'http://localhost:7780/admin', header: { 'X-M2-Admin-Auto-Login': 'admin:admin1234' } },
  __SHOPPING__: {
    origin: 'http://localhost:7770',
    header: { 'X-M2-Customer-Auto-Login': 'emma.lopez@gmail.com:Password.123' },
  },
};

/** An answer-only retrieve task on the Magento sites. */
const answerOnly = (t) =>
  t.sites.every((s) => s === 'shopping' || s === 'shopping_admin') &&
  t.eval.length === 1 &&
  t.eval[0].evaluator === 'AgentResponseEvaluator' &&
  String(t.eval[0].expected?.task_type).toLowerCase() === 'retrieve';

/** The site a start URL names. */
const siteOf = (url) => Object.keys(SITES).find((k) => url.includes(k));

export const name = 'webarena-verified';

/** The answer-only retrieve tasks in the shared shape. */
export async function load() {
  return JSON.parse(readFileSync(DATASET, 'utf8'))
    .filter(answerOnly)
    .map((t) => {
      const key = siteOf(t.start_urls[0]);
      return {
        id: String(t.task_id),
        website: t.start_urls[0].replace(key, SITES[key].origin),
        site: key,
        task: t.intent,
        reference: t.eval[0].expected,
        schema: t.eval[0].results_schema || {},
      };
    });
}

export const startUrl = (task) => task.website;

/** The intent plus the answer shape the evaluator reads (format-bench prompt.txt, cut to what applies here). */
export const prompt = (task) => `${task.task}

The site is ${task.website} and you are already logged in. Do not change store data (no saving, deleting or ordering); filtering and searching are fine.

When you are done, your final reply must be ONLY this JSON object, nothing else:
{"task_type":"RETRIEVE","status":"SUCCESS","retrieved_data":[...]}
- retrieved_data must match this JSON schema: ${JSON.stringify(task.schema)}
- If what the task asks for does not exist, use "status":"NOT_FOUND_ERROR" with "retrieved_data":null.
- "Return the value as a number" means ONE number: add amounts up and give the total.
- Give each value exactly as the site writes it, including suffixes, option text and units.
- Give a star rating as a number of stars (20%=1 ... 100%=5).
- Answer with every match: page through the whole list, not only the first page.`;

/** Logs the fresh profile in: one navigation with the auto-login header, then the header is dropped. */
export async function prepare(task, chrome) {
  const { origin, header } = SITES[task.site];
  await withPage(chrome, async ({ send, once }) => {
    await send('Network.enable');
    await send('Page.enable');
    await send('Network.setExtraHTTPHeaders', { headers: header });
    const loaded = once('Page.loadEventFired');
    await send('Page.navigate', { url: origin });
    await Promise.race([loaded, new Promise((r) => setTimeout(r, LOGIN_WAIT_MS))]);
    await send('Network.setExtraHTTPHeaders', { headers: {} });
  });
}

/** The JSON object in the agent's final text; null when there is none. */
function answerJson(text = '') {
  try {
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    return null;
  }
}

/** The official evaluator on the agent's answer. */
export async function grade(_ctx, traj, dir) {
  const response = answerJson(traj.answer?.text) || { task_type: 'RETRIEVE', status: 'UNKNOWN_ERROR', retrieved_data: null };
  writeFileSync(join(dir, 'agent_response.json'), JSON.stringify(response, null, 2));
  writeFileSync(join(dir, 'network.har'), harFor(traj.task.website));
  const out = execFileSync('uv', ['run', '--project', WAV, 'python', SCORER, traj.task.id, dir], { cwd: WAV }).toString();
  const r = JSON.parse(out.trim().split('\n').at(-1));
  return { success: r.score >= 1 ? 1 : 0, details: { ...r, response, expected: traj.task.reference }, judgeTokens: { input: 0, output: 0 } };
}
