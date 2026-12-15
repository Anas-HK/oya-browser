/**
 * What each persona's login state holds: how many cookies, which sites, when
 * it changed. Small enough to keep in memory for every persona, so a list of
 * personas never opens anyone's login state. Each summary is stored sealed
 * beside the state it describes and rewritten with it.
 *
 * A deployment from before summaries has none: they are built once, behind the
 * running server, a page of stored personas at a time. A marker row records
 * how far the build has got, so a restart carries on rather than starting over.
 */
import { sealText, openText } from '../../platform/secrets.ts';
import { RecordTable } from '../../platform/storage/index.ts';
import { expired, validCookie } from './cookie-rules.ts';
import { LOGIN_BACKFILL_PAGE, LOGIN_BACKFILL_RETRY_MS } from './constants.ts';

/** Metadata only; credential values never belong in a list. */
export type LoginSummary = {
  /** How many unexpired cookies the persona holds. */
  cookies: number;
  /** The sites it holds cookies or localStorage for, sorted. */
  sites: string[];
  /** When its state last changed, or null if it never did. */
  updatedAt: string | null;
};

/** Where summaries are kept, sealed per persona. */
const table = new RecordTable('persona_login_summaries');
/** The login states they are first built from. */
const states = new RecordTable('persona_logins');
/** persona id -> its summary as last saved. */
const summaries = new Map<string, LoginSummary>();
/** The row that says the first build finished. No persona id starts with '#'. */
const BUILT = '#built';

/** The seal scope of a persona's summary. */
const scope = (id: string) => `login-summary:${id}`;

/** A summary of these unexpired cookies and this localStorage. */
export function summarise(cookies: any[], origins: Record<string, any>, updatedAt: string | null): LoginSummary {
  const sites = new Set<string>(cookies.map((c) => c.domain.replace(/^\./, '')));
  // An origin that does not parse (stored before origins were checked) is left out: it must not fail a save.
  for (const [origin, items] of Object.entries(origins))
    if (Object.keys(items || {}).length && URL.canParse(origin)) sites.add(new URL(origin).hostname);
  return { cookies: cookies.length, sites: [...sites].sort(), updatedAt };
}

/** A persona's summary as last saved; one with nothing stored holds nothing. */
export const savedSummary = (id: string): LoginSummary =>
  summaries.get(id) ?? { cookies: 0, sites: [], updatedAt: null };

/**
 * Personas wiped while the first build runs. The build reads a page of stored states and writes their
 * summaries a moment later; without this, a persona erased in between would get a summary written back
 * from the row read before it was erased.
 */
const wiped = new Set<string>();
/** Whether the first build is still going, so a second boot call never starts another beside it. */
let running = false;

/** Drops a persona's summary from memory; its row goes with its state's. */
export function forgetSummary(id: string) {
  summaries.delete(id);
  if (running) wiped.add(id);
}

/**
 * Stores these summaries, then keeps them, and removes those of `gone` personas. Stored first: memory is how
 * the build tells which personas still need one, so a summary remembered before a write that then failed
 * would never be written at all.
 */
export async function rememberSummary(entries: [string, LoginSummary][], gone: string[] = []) {
  // A summary saved with its state is current: the persona was filled again after any wipe.
  for (const [id] of entries) wiped.delete(id);
  await store(entries);
  await table.remove(gone);
}

/** Stores summaries, then keeps them in memory. */
async function store(entries: [string, LoginSummary][]) {
  await table.put(entries.map(([id, summary]) => [id, sealText(scope(id), summary)]));
  for (const [id, summary] of entries) summaries.set(id, summary);
}

/** Takes back the summaries of personas wiped while their page was being written. */
async function unbuild(ids: string[]) {
  for (const id of ids) summaries.delete(id);
  await table.remove(ids);
}

/** A stored login state's summary, or null for one that cannot be opened: it must not stop the rest. */
function summaryOfSealed(id: string, sealed: string): LoginSummary | null {
  try {
    const state = openText(`login:${id}`, sealed);
    const cookies = (state.cookies || []).filter((c) => validCookie(c) && !expired(c));
    return summarise(cookies, state.origins || {}, state.updatedAt || null);
  } catch (e) {
    console.error(`[profiles] Could not summarise ${id}:`, e.message);
    return null;
  }
}

/** Summarises one page of stored states that have no summary yet, never one wiped since the page was read. */
async function buildPage(page: [string, string][]) {
  const missing = page.filter(([id]) => !summaries.has(id) && !wiped.has(id));
  const built = missing.map(([id, sealed]) => [id, summaryOfSealed(id, sealed)] as const);
  await store(built.filter((entry): entry is [string, LoginSummary] => entry[1] !== null));
  await unbuild(page.map(([id]) => id).filter((id) => wiped.has(id)));
}

/** Where the first build has got to: the last persona summarised, and whether it finished. */
type Progress = {
  /** The id the next page starts after; '' before the first. */
  after: string;
  /** Whether every stored state has been summarised. */
  done: boolean;
};

/** Records how far the first build has got, so a restart carries on from there rather than starting over. */
const mark = (progress: Progress) => table.put([[BUILT, sealText(scope(BUILT), progress)]]);

/** How far a previous run got; from the start when there is no readable mark. */
function progressOf(sealed?: string): Progress {
  try {
    return sealed ? openText(scope(BUILT), sealed) : { after: '', done: false };
  } catch {
    return { after: '', done: false };
  }
}

/** Builds the summaries a deployment from before them lacks, a page at a time from `after`, marking each page. */
async function build(after: string) {
  for (let page = await states.page(after, LOGIN_BACKFILL_PAGE); page.length;) {
    await buildPage(page);
    after = page[page.length - 1][0];
    await mark({ after, done: false });
    page = await states.page(after, LOGIN_BACKFILL_PAGE);
  }
  await mark({ after, done: true });
}

/** The first build, running or finished. */
let building: Promise<void> = Promise.resolve();
/** Resolves once every stored login state has a summary. Until then a persona not yet reached reads as empty. */
export const summariesBuilt = () => building;

/** Waits before another try, without keeping a stopping server alive. */
const pause = () => new Promise<void>((done) => void setTimeout(done, LOGIN_BACKFILL_RETRY_MS).unref?.());

/** How far the build has got, as stored; from the start when the mark cannot be read either. */
const reached = async () => progressOf(await table.get(BUILT).catch(() => undefined)).after;

/** One try at the build: whether it finished. A failure is logged, never thrown. */
async function tried(after: string) {
  try {
    await build(after);
    return true;
  } catch (e) {
    console.error('[profiles] Building login summaries failed; trying again shortly:', e.message);
    return false;
  }
}

/**
 * Builds until it is done. A failure (storage briefly down) is tried again from where it stopped, not
 * left for the next restart: until the build ends, personas it has not reached list as holding nothing.
 */
async function buildUntilDone(after: string) {
  while (!(await tried(after))) {
    await pause();
    after = await reached();
  }
  running = false;
  wiped.clear();
}

/** Starts the first build without waiting for it, unless it is already going. */
function buildFrom(after: string) {
  if (running) return;
  running = true;
  building = buildUntilDone(after);
}

/** Keeps one stored summary; one that cannot be opened is skipped, and rewritten with the persona's next save. */
function keepStored(id: string, sealed: string) {
  try {
    summaries.set(id, openText(scope(id), sealed));
  } catch (e) {
    console.error(`[profiles] Could not open ${id}'s login summary:`, e.message);
  }
}

/**
 * Loads every summary before personas are listed. Where they were never built, the build runs behind the
 * server rather than before it: reading every stored login state can take minutes, and nothing listens until
 * boot returns, so waiting here would have the platform kill the server as unresponsive.
 */
export async function restoreSummaries() {
  const stored = await table.load();
  const progress = progressOf(stored.get(BUILT));
  stored.delete(BUILT);
  for (const [id, sealed] of stored) keepStored(id, sealed);
  if (!progress.done) buildFrom(progress.after);
}
