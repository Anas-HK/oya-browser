/**
 * Which personas' login state is in memory, and how it gets there and leaves.
 * The stored table is the truth; memory holds only the personas something is
 * using. A persona is read and opened the first time it is needed (`open`,
 * `use`), kept while a browser runs as it or a change is unsaved, and dropped
 * after (`settle`). Loading every persona at boot once cost 14 GB for 75 in use.
 *
 * Reading or changing a persona that is not loaded throws: answering "empty"
 * would export nothing, and writing would replace its stored logins with an
 * empty jar. A row is removed only for a persona that was cleared, never
 * because memory holds nothing for it.
 */
import { sealText, openText } from '../../platform/secrets.ts';
import { RecordTable } from '../../platform/storage/index.ts';
import { HttpError } from '../../platform/errors.ts';
import { Status } from '../../platform/http-status.ts';
import { cookieKey, expired, validCookie } from './cookie-rules.ts';
import { markDirty, saveWith, unsaved } from './login-saves.ts';
import { type LoginSummary, forgetSummary, rememberSummary, summarise } from './login-summaries.ts';

/** Where login state is kept, sealed per persona. */
const table = new RecordTable('persona_logins');
/** persona id -> (cookie key -> cookie), for the personas in memory. */
const jars = new Map<string, Map<string, any>>();
/** persona id -> localStorage by origin, for the personas in memory. */
const origins = new Map<string, Record<string, any>>();
/** persona id -> ISO time its state last changed, for the personas in memory. */
const updated = new Map<string, string | null>();
/** Reads in flight, so two callers opening one persona share one read. */
const opening = new Map<string, Promise<void>>();
/** Callers working on a persona right now (`use`), which keeps it in memory. */
const pins = new Map<string, number>();
/** Personas cleared since their last save: the only ones whose stored row may be removed. */
const cleared = new Set<string>();
/** Personas erased for good: nothing of theirs is stored again, whatever a browser still connected sends. */
const erased = new Set<string>();
/** Bumped on every clear, so a read that began before one is done again rather than trusted. */
let wipes = 0;
/** How many browsers run as a persona now; one in use is never dropped. */
let inUse: (id: string) => number = () => 0;

/** Sets how the store learns a persona is in use: the persona slots, given by the composition root. */
export const usedBy = (count: (id: string) => number) => void (inUse = count);

/** Whether a persona's login state is in memory. */
export const isLoaded = (id: string) => jars.has(id);

/** Puts a persona's state in memory. */
function install(id: string, cookies: any[], storage: Record<string, any>, at: string | null) {
  jars.set(id, new Map(cookies.filter(validCookie).map((c) => [cookieKey(c), c])));
  origins.set(id, storage);
  updated.set(id, at);
}

/** Opens one persona's sealed state into memory. */
export function loadSealed(id: string, sealed: string) {
  const state = openText(`login:${id}`, sealed);
  install(id, state.cookies || [], state.origins || {}, state.updatedAt || null);
}

/** Puts a persona with nothing stored in memory, empty, unless it is already there. */
export function ensure(id: string) {
  if (!jars.has(id)) install(id, [], {}, null);
}

/** A persona's stored row, read again if anyone was cleared meanwhile: a row read before a clear may be gone. */
async function stored(id: string): Promise<string | undefined> {
  if (erased.has(id)) return undefined;
  const seen = wipes;
  const sealed = await table.get(id);
  return seen === wipes ? sealed : stored(id);
}

/** Reads a persona's stored state into memory; one that was cleared or loaded meanwhile is left as it is. */
async function read(id: string) {
  const sealed = await stored(id);
  if (jars.has(id)) return;
  if (sealed) loadSealed(id, sealed);
  else ensure(id);
}

/** Makes sure a persona's login state is in memory. Await it before the first read or change. */
export function open(id: string): Promise<void> {
  if (jars.has(id)) return Promise.resolve();
  const pending = opening.get(id) ?? read(id).finally(() => opening.delete(id));
  opening.set(id, pending);
  return pending;
}

/** One caller fewer is working on the persona. */
function unpin(id: string) {
  const left = (pins.get(id) || 1) - 1;
  if (left) pins.set(id, left);
  else pins.delete(id);
}

/**
 * Runs `work` with the persona's state in memory, for a caller that holds no
 * browser slot (an HTTP route, a profile save). The state stays until the work
 * is done and anything it changed is written.
 */
export async function use<T>(id: string, work: () => T | Promise<T>): Promise<T> {
  pins.set(id, (pins.get(id) || 0) + 1);
  try {
    await open(id);
    return await work();
  } finally {
    unpin(id);
    settle(id);
  }
}

/** Drops a persona from memory once nothing uses it and nothing of it is unsaved. */
export function settle(id: string) {
  if (!jars.has(id) || pins.has(id) || inUse(id) > 0 || unsaved(id)) return;
  jars.delete(id);
  origins.delete(id);
  updated.delete(id);
}

/** What a persona must have in memory, or a refusal: never a made-up empty value. */
function loaded<T>(map: Map<string, T>, id: string): T {
  const value = map.get(id);
  if (value === undefined) throw new HttpError(Status.CONFLICT, 'Persona login state is not loaded');
  return value;
}

/** The loaded persona's cookie jar. */
export const jarOf = (id: string) => loaded(jars, id);
/** The loaded persona's localStorage, by origin. */
export const storageOf = (id: string) => loaded(origins, id);
/** When the loaded persona's state last changed. */
export const changedAt = (id: string) => updated.get(id) || null;

/** Replaces the loaded persona's localStorage. */
export function setStorage(id: string, values: Record<string, any>) {
  loaded(origins, id);
  origins.set(id, values);
}

/** Mark a loaded persona's state as changed and schedule a save. */
export function changed(id: string) {
  updated.set(id, new Date().toISOString());
  markDirty(id);
}

/** Empties a persona, loaded or not, and marks its stored row for removal. */
export function wipe(id: string) {
  wipes++;
  install(id, [], {}, null);
  cleared.add(id);
  forgetSummary(id);
  changed(id);
}

/** Queue a loaded persona for the next save without touching when it changed (an import). */
export const queueSave = markDirty;

/** The loaded persona's unexpired cookies. */
export const liveCookies = (id: string) => [...jarOf(id).values()].filter((c) => !expired(c));

/** One persona's saved state: unexpired cookies, localStorage and when it changed. */
const stateOf = (id: string) => ({ cookies: liveCookies(id), origins: storageOf(id), updatedAt: changedAt(id) });

/** The loaded persona's summary, as it stands now. */
export const liveSummary = (id: string): LoginSummary => summarise(liveCookies(id), storageOf(id), changedAt(id));

/** Whether a cleared persona still holds nothing. */
const emptied = (id: string) =>
  cleared.has(id) && jars.get(id)?.size === 0 && !Object.keys(origins.get(id) || {}).length;

/** Whether a persona's stored row goes: it was erased, or cleared and left empty. Never because memory holds nothing. */
const goes = (id: string) => erased.has(id) || emptied(id);

/** Empties these personas for good: their rows are removed, and nothing is stored for them again. */
export function wipeForGood(ids: string[]) {
  for (const id of ids) {
    erased.add(id);
    wipe(id);
  }
}

/** Stores the loaded personas' sealed state, each with its summary. */
async function putKept(ids: string[]) {
  await table.put(ids.map((id) => [id, sealText(`login:${id}`, stateOf(id))]));
  await rememberSummary(ids.map((id) => [id, liveSummary(id)]));
}

/** Removes the rows of personas that were cleared and stayed empty. */
async function removeGone(ids: string[]) {
  await table.remove(ids);
  await rememberSummary([], ids);
  for (const id of ids) cleared.delete(id);
}

/** The save queue's writer: stores what is loaded, removes what was cleared, and touches nothing else. */
async function persist(ids: string[]) {
  const gone = ids.filter(goes);
  await putKept(ids.filter((id) => jars.has(id) && !gone.includes(id)));
  await removeGone(gone);
}

saveWith({ write: persist, written: (ids) => ids.forEach(settle) });
