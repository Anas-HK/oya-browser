/** Generate the complete Node example from the same editor snapshot Run consumes. */
import { compileScript } from './script';
import { SDK_TIMEOUT_MS } from './constants';
import { TITLE_ATTEMPTS, TITLE_INTERVAL_MS } from './constants';

/** Match the three operations available in the hosted editor, including native tab IDs. */
const operations = `const opened = new Set();
function pageUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}
const browser = {
  async openTab(value) {
    const url = pageUrl(value);
    if (!url) throw new Error('Enter an HTTP or HTTPS URL without embedded credentials.');
    const id = String(await session.openTab(url));
    opened.add(id);
    return id;
  },
  async tabs() {
    return (await session.tabs()).map(({ id, url, title }) => ({ id: String(id), url, title }));
  }
};`;

/** Only a tab opened by the current submission may satisfy its wait. */
const waitHelper = `async function waitForTab(id) {
  if (!opened.has(id)) throw new Error('waitForTab needs an id returned by browser.openTab in this run.');
  for (let attempt = 0; attempt < ${TITLE_ATTEMPTS}; attempt++) {
    const tab = (await browser.tabs()).find(item => item.id === id);
    if (tab?.title.trim() && pageUrl(tab.url)) return tab;
    await new Promise(resolve => setTimeout(resolve, ${TITLE_INTERVAL_MS}));
  }
  throw new Error('The tab opened, but it did not return a page title in time.');
}`;

/** Keep the allocation id if the SDK loses its connection while waiting for the browser. */
const trackStart = `let sessionId;
let taskSignal;
async function trackedFetch(url, init) {
  const signals = [taskSignal, init?.signal].filter(Boolean);
  const response = await fetch(url, { ...init, signal: signals.length ? AbortSignal.any(signals) : undefined });
  if (response.ok && new URL(url).pathname === '/api/browsers/start') {
    const session = await response.clone().json();
    if (session.provider === 'oya-cloud' && !session.reused) sessionId = session.id;
  }
  return response;
}`;

/** Credentials come from the invoking environment. */
const preamble = (
  origin: string,
) => `if (!process.env.OYA_API_KEY) throw new Error('Set OYA_API_KEY to your project API key.');
${trackStart}

const baseUrl = process.env.OYA_BASE_URL ?? ${JSON.stringify(origin)};
const oya = new Oya({ apiKey: process.env.OYA_API_KEY, baseUrl, fetch: trackedFetch });
let session;
${operations}

${waitHelper}`;

/** Cleanup covers readiness errors as well as errors from the editor. */
const cleanup = `} finally {
  if (sessionId) {
    const cleanupSdk = new Oya({ apiKey: process.env.OYA_API_KEY, baseUrl });
    const result = await cleanupSdk.control.stop(sessionId);
    if (!result.sandboxRemoved) {
      const session = await cleanupSdk.control.session(sessionId);
      if (!['failed', 'stopped'].includes(session.state)) throw new Error('Check cloud session cleanup: ' + sessionId);
    }
  }
}
`;

/** Starting a browser only begins after its recovery transport and finally handler exist. */
const run = `const launchKey = process.env.OYA_LAUNCH_KEY || crypto.randomUUID();
const options = { provider: 'oya-cloud', idempotencyKey: launchKey };
async function startSession() {
  try { return await oya.browser.start(options); }
  catch (error) {
    if (sessionId || (error.status >= 400 && error.status < 500)) throw error;
    // An uncertain response may already own a browser. Recover that same launch.
    console.error('Recovering start. If interrupted, retry with OYA_LAUNCH_KEY=' + launchKey);
    return oya.browser.start(options);
  }
}
try {
  session = await startSession();
  taskSignal = AbortSignal.timeout(${SDK_TIMEOUT_MS});
  const deadline = new Promise((_, reject) =>
    taskSignal.addEventListener('abort', () => reject(new Error('The run timed out.')), { once: true }));
  await Promise.race([runExample(), deadline]);`;

/** A temporarily incomplete draft still has a complete, selectable document. */
function usedOperations(source: string) {
  try {
    return new Set(compileScript(source).map((step) => step.op));
  } catch {
    return new Set<string>(['protocol', 'replay'].filter((_, i) => source.includes(['cdp', 'playbook'][i])));
  }
}

/** Include only the integration helpers used by this document, in their original readable form. */
function integrations(source: string) {
  const capabilities = usedOperations(source);
  const protocolCall = `const cdp = { version: async () => readProtocol(await oya.browser.get(session.id), taskSignal, baseUrl) };`;
  const replayCall = 'const playbook = { navigate: url => replayNavigation(session, url) };';
  const protocol = capabilities.has('protocol') ? [process.env.NEXT_PUBLIC_PROTOCOL_EXAMPLE, protocolCall] : [];
  const replay = capabilities.has('replay') ? [process.env.NEXT_PUBLIC_REPLAY_EXAMPLE, replayCall] : [];
  return [...protocol, ...replay].join('\n');
}

/** The immutable opening keeps the editable task visible at the top of the module. */
const prefix =
  "import { Oya } from '@oya-ai/browser';\n\nasync function runExample() {\n// Editable code begins here.\n";

/** The number of fixed lines preceding the user's source in the full file. */
export const BODY_OFFSET = prefix.split('\n').length - 1;

/** Keep every typed character while the source is incomplete or temporarily invalid. */
export function exampleFile(source: string, origin: string) {
  const suffix = ['', '// End editable code.', '}', '', preamble(origin), integrations(source), '', run, cleanup].join(
    '\n',
  );
  return { text: prefix + source + suffix, range: { from: prefix.length, tail: suffix.length } };
}

/** Validate the active part before exporting an executable module. */
export function standaloneExample(source: string, origin: string) {
  compileScript(source);
  return exampleFile(source, origin).text;
}
