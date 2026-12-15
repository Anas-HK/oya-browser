/**
 * Durable, persona-scoped login state. Cookies and localStorage share one store.
 *
 * A persona's state is in memory only while something uses it (login-memory.ts):
 * await `open` or wrap the work in `use` before reading or changing it. The
 * functions here stay synchronous, and refuse a persona that is not loaded.
 */
import { createHash } from 'node:crypto';
import { defaultPersonaSeed } from './fingerprint.ts';
import { dataPath } from '../../platform/paths.ts';
import { importLegacyFile } from '../../platform/storage/index.ts';
import {
  cookieKey,
  validCookie,
  expired,
  isRecord,
  hostsOf,
  carries,
  validOrigin,
  storageEntries,
} from './cookie-rules.ts';
import { IMPORT_MARK_CHARS, LOGIN_FILE_VERSION, MAX_STORAGE_ORIGINS } from './constants.ts';
import { drain } from './login-saves.ts';
import { restoreSummaries, savedSummary } from './login-summaries.ts';
import {
  changed,
  ensure,
  isLoaded,
  jarOf,
  liveCookies,
  liveSummary,
  loadSealed,
  queueSave,
  setStorage,
  storageOf,
  wipe,
  wipeForGood,
} from './login-memory.ts';

export { drain } from './login-saves.ts';
export { open, use, settle, usedBy, isLoaded } from './login-memory.ts';
export { summariesBuilt } from './login-summaries.ts';

/** The file it lived in before storage drivers, imported once. */
const LEGACY_FILE = dataPath('cookies.json');

/**
 * Before accepting browsers: the legacy file if it is still there, then the summaries. No persona's login
 * state is loaded; each is read when a browser first needs it.
 */
export async function restore() {
  await importLegacyFile(LEGACY_FILE, async (data) => {
    load(data);
    await drain();
  });
  await restoreSummaries();
}

/**
 * Takes in the legacy file: sealed records, or the old key-per-jar dump to
 * migrate. A bare array came from before jars had owners; never guess one, so
 * it is only set aside.
 */
function load(data) {
  if (Array.isArray(data)) return;
  if (data.version !== LOGIN_FILE_VERSION) return loadUnscoped(data);
  for (const [id, sealed] of Object.entries(data.records || {})) {
    loadSealed(id, sealed as string);
    queueSave(id);
  }
}

/** Migrates the old key-per-jar file: persona ids stay, API keys map to their default persona. */
function loadUnscoped(data) {
  for (const [key, cookies] of Object.entries(data)) {
    if (!Array.isArray(cookies)) continue;
    const id = /^(apikey-[0-9a-f]{12}|p-[0-9a-f]{16})$/.test(key) ? key : defaultPersonaSeed(key).id;
    ensure(id);
    mergeDump(id, cookies);
  }
}

/** A cookie as the browser sent it: without the stamp and the import mark this store adds. */
const unstamped = ({ t: _t, i: _i, ...cookie }) => JSON.stringify(cookie);
/** A short fingerprint of a cookie as it was imported, so a later import can tell whether Oya changed it since. */
const markOf = (c) => createHash('sha256').update(unstamped(c)).digest('base64url').slice(0, IMPORT_MARK_CHARS);

/**
 * Keeps a cookie, stamped with when it last really changed. A dump repeats the
 * whole jar on every connect, so a repeat keeps its stamp: the stamp is how a
 * browser tells a cookie another browser refreshed since it last synced from
 * one it already has, and stale copies stopped overwriting fresh logins.
 */
function keep(jar, c, mark = jar.get(cookieKey(c))?.i) {
  const key = cookieKey(c);
  const old = jar.get(key);
  jar.set(key, { ...c, t: old && unstamped(old) === unstamped(c) ? old.t : Date.now(), ...(mark ? { i: mark } : {}) });
}

/** Whether an import may replace `old`: nothing is there, or it is still exactly what an import brought. */
const replaceable = (old) => !old || (!!old.i && markOf(old) === old.i);

/**
 * Merge another browser's cookies into the persona: fill what it lacks and refresh what
 * Oya has not changed since the last import. A login made in Oya since is newer than the
 * other browser's copy, so it is kept; re-importing used to sign it out. Returns the
 * unexpired cookies.
 */
export function mergeImport(id, cookies) {
  if (!id || !Array.isArray(cookies)) return [];
  const jar = jarOf(id);
  for (const c of cookies.filter(validCookie))
    if (!expired(c) && replaceable(jar.get(cookieKey(c)))) keep(jar, c, markOf(c));
  changed(id);
  return getAll(id);
}

/** Merge a full cookie dump into the persona's jar; expired ones remove their match. Returns the unexpired cookies. */
export function mergeDump(id, cookies) {
  if (!id || !Array.isArray(cookies)) return [];
  const jar = jarOf(id);
  for (const c of cookies.filter(validCookie)) {
    if (expired(c)) jar.delete(cookieKey(c));
    else keep(jar, c);
  }
  changed(id);
  return getAll(id);
}

/** Apply one cookie added or removed in the browser. */
export function applyChange(id, change) {
  if (!id || !validCookie(change?.cookie)) return null;
  const jar = jarOf(id),
    c = change.cookie;
  if (change.removed || expired(c)) jar.delete(cookieKey(c));
  else keep(jar, c);
  changed(id);
  return change;
}

/** The persona's unexpired cookies. */
export const getAll = (id) => liveCookies(id);

/** The persona's cookies that a request to any of these hosts would carry (at most 20 hosts). */
export function getForDomains(id, domains) {
  if (!Array.isArray(domains)) return [];
  const hosts = hostsOf(domains);
  return getAll(id).filter((c) => carries(c, hosts));
}

/** The persona's localStorage, by origin. */
export const getStorage = (id) => storageOf(id);

/** Replace only visited origins, including empty storage after logout. */
export function mergeStorage(id, values) {
  if (!id || !isRecord(values)) return;
  const current = { ...getStorage(id) };
  for (const [origin, items] of Object.entries(values).slice(0, MAX_STORAGE_ORIGINS)) {
    const entries = validOrigin(origin) && storageEntries(items);
    if (entries) current[origin] = Object.fromEntries(entries);
  }
  setStorage(id, current);
  changed(id);
}

/**
 * Metadata only; credential values never belong in a list. Live for a persona in memory, else as last
 * saved: a list of personas reads this for each one, and must not load anyone's login state to do it.
 */
export const summary = (id) => (isLoaded(id) ? liveSummary(id) : savedSummary(id));

/** Forget the persona's cookies and storage, whether or not it is loaded. */
export function clear(id) {
  if (id) wipe(id);
}

/**
 * Forget these personas' login state for good and wait until their stored rows are gone, for erasure.
 * A browser still connected as one of them can no longer have anything stored for it.
 */
export async function erase(ids: string[]) {
  wipeForGood(ids.filter(Boolean));
  await drain();
}
