/** The installed JavaScript SDK drives the same browser and URL shown in the example. */
import { Oya } from '@oya-ai/browser';
import { readProtocol } from './protocol.example.mjs';
import { replayNavigation } from './replay.example.mjs';
import { apiOrigin } from '@/lib/api';
import { TITLE_ATTEMPTS, TITLE_INTERVAL_MS } from './constants';

/** Only navigable web URLs without embedded credentials are accepted. */
export function pageUrl(input: string) {
  try {
    const url = new URL(input);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

/** Read only the tab this example opened, even when another tab is active. */
async function loadedTab(browser: ProjectBrowser, id: string, signal: AbortSignal) {
  for (let attempt = 0; attempt < TITLE_ATTEMPTS; attempt++) {
    signal.throwIfAborted();
    const tab = (await browser.tabs()).find((item) => String(item.id) === id);
    if (tab?.title.trim() && pageUrl(tab.url)) return tab;
    await new Promise((done) => setTimeout(done, TITLE_INTERVAL_MS));
  }
  throw new Error('The tab opened, but it did not return a page title in time.');
}

/** Attach the project and cancellation signal to all SDK requests. */
function projectSdk(key: string, signal: AbortSignal) {
  const fetchSdk: typeof fetch = (url, init) =>
    fetch(url, { ...init, signal: AbortSignal.any([signal, ...(init?.signal ? [init.signal] : [])]) });
  return new Oya({ apiKey: key, baseUrl: apiOrigin(), fetch: fetchSdk });
}

/** Cancel pending SDK calls when this project or example closes. */
export async function readPageTitle(key: string, browserId: string, input: string, signal: AbortSignal) {
  const url = pageUrl(input);
  if (!url) throw new Error('Enter an HTTP or HTTPS URL without embedded credentials.');
  const oya = projectSdk(key, signal);
  const browser = await oya.browser.get(browserId);
  signal.throwIfAborted();
  const id = String(await browser.openTab(url));
  return (await loadedTab(browser, id, signal)).title;
}

/** The bounded read loop displayed in the copyable example. */
const snippetLoop = `for (let i = 0; i < ${TITLE_ATTEMPTS}; i++) {
  const tab = (await browser.tabs()).find(t => t.id === id);
  if (tab?.title.trim() && /^https?:/.test(tab.url)) {
    console.log(tab.title);
    break;
  }
  if (i === ${TITLE_ATTEMPTS - 1}) throw new Error('Page title unavailable');
  await new Promise(done => setTimeout(done, ${TITLE_INTERVAL_MS}));
}`;

/** A standalone Node.js example interpolates only public input. Credentials come from the environment. */
export function sdkSnippet(browserId: string, url: string) {
  return `import { Oya } from '@oya-ai/browser';

const oya = new Oya({
  apiKey: process.env.OYA_API_KEY,
  baseUrl: ${JSON.stringify(apiOrigin())},
});
const browser = await oya.browser.get(${browserId ? JSON.stringify(browserId) : 'process.env.OYA_BROWSER_ID'});
const id = await browser.openTab(${url ? JSON.stringify(url) : 'process.env.PAGE_URL'});

${snippetLoop}`;
}

/** Only plain tab metadata leaves the SDK adapter. */
export interface ScriptTab {
  /** Stable tab identifier. */
  id: string;
  /** Browser-reported destination. */
  url: string;
  /** Browser-reported page title. */
  title: string;
}

/** Only public product metadata can be printed from the gateway. */
export interface ProtocolVersion {
  /** Browser product reported by Oya. */ product: string;
  /** External protocol revision. */ protocolVersion: string;
}

/** Project authorization stays inside the SDK client; scripts cannot inspect it. */
export async function scriptBrowser(key: string, browserId: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const sdk = projectSdk(key, signal);
  return scriptOperations(sdk, await sdk.browser.get(browserId), signal);
}

/** Mint a fresh ticket for this specific browser immediately before connecting. */
async function versionOf(sdk: Oya, id: string, signal: AbortSignal): Promise<ProtocolVersion> {
  const browser = await sdk.browser.get(id);
  return readProtocol(browser, signal, apiOrigin()) as Promise<ProtocolVersion>;
}

/** Isolate the supported operations from the SDK client and its credentials. */
function scriptOperations(sdk: Oya, browser: ProjectBrowser, signal: AbortSignal) {
  const opened = new Set<string>();
  return {
    protocol: () => versionOf(sdk, browser.id, signal),
    replay: (url: string) => replayNavigation(browser, url),
    open: async (input: string) => openWebTab(browser, input, opened, signal),
    tabs: async () => (await browser.tabs()).map(({ id, url, title }) => ({ id: String(id), url, title })),
    wait: async (id: string) => waitForOpened(browser, id, opened, signal),
  };
}

/** The SDK instance scoped to the current browser and request signal. */
type ProjectBrowser = Awaited<ReturnType<Oya['browser']['get']>>;

/** Validate destinations before sending the real openTab operation. */
async function openWebTab(browser: ProjectBrowser, input: string, opened: Set<string>, signal: AbortSignal) {
  const url = pageUrl(input);
  if (!url) throw Error('Enter an HTTP or HTTPS URL without embedded credentials.');
  signal.throwIfAborted();
  const id = String(await browser.openTab(url));
  opened.add(id);
  return id;
}

/** Never substitute another active tab while the new destination loads. */
async function waitForOpened(browser: ProjectBrowser, id: string, opened: Set<string>, signal: AbortSignal) {
  if (!opened.has(id)) throw Error('waitForTab needs an id returned by browser.openTab in this run.');
  const tab = await loadedTab(browser, id, signal);
  return { id: String(tab.id), url: tab.url, title: tab.title };
}
