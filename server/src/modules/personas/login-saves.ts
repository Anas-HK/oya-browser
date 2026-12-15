/**
 * The login store's save queue: which personas changed, and one batched,
 * serialized write for them. Changes are gathered for half a second, written
 * one write at a time, and a failed write keeps its personas queued. The queue
 * knows nothing of what a persona holds; login-memory.ts gives it the writer.
 */
import { LOGIN_SAVE_DELAY_MS } from './constants.ts';

/** Writes these personas' state, and hears which were written. */
type Hooks = {
  /** Stores (or removes) each persona's state; a rejection keeps them queued. */
  write: (ids: string[]) => Promise<void>;
  /** Told the personas a write stored, so memory can let go of the ones nobody uses. */
  written: (ids: string[]) => void;
};

/** Personas whose state changed since it was last written. */
const dirty = new Set<string>();
/** Personas in the write in flight: still unsaved until it lands. */
const inFlight = new Set<string>();
/** Bumped on every change; the save catches up to it. */
let revision = 0;
/** The revision last written. */
let savedRevision = 0;
/** The pending save, if one is scheduled. */
let timer: ReturnType<typeof setTimeout> | null = null;
/** The write in flight, if any. */
let writing: Promise<void> | null = null;
/** The writer and its listener; nothing is written until the store sets them. */
let hooks: Hooks = { write: async () => {}, written: () => {} };

/** Sets how changed personas are written. Called once, by the store that owns their state. */
export const saveWith = (using: Hooks) => void (hooks = using);

/** Queue a persona's state for the next save. */
export function markDirty(id: string) {
  dirty.add(id);
  revision++;
  if (!timer) scheduleSave();
}

/** Whether a persona has a change not yet stored: memory must keep it until it is. */
export const unsaved = (id: string) => dirty.has(id) || inFlight.has(id);

/** Saves after the batching delay; a failed save keeps its personas queued and tries again. */
function scheduleSave() {
  timer = setTimeout(() => {
    timer = null;
    flush().catch((e) => console.error('[profiles] Save failed:', e.message));
  }, LOGIN_SAVE_DELAY_MS);
  timer.unref?.();
}

/** Serialize writers; one write at a time, each covering what changed before it began. */
async function flush(): Promise<void> {
  if (writing) return flushAfterWrite();
  if (savedRevision === revision) return;
  writing = writeRecords(revision);
  try {
    await writing;
  } finally {
    writing = null;
  }
}

/** Waits out the write in flight, then flushes whatever it missed. */
async function flushAfterWrite() {
  await writing;
  return flush();
}

/** Takes the queued personas for one write; they count as unsaved until it ends. */
function takeDirty() {
  const ids = [...dirty];
  dirty.clear();
  for (const id of ids) inFlight.add(id);
  return ids;
}

/** Writes these personas; on failure they are queued again before they stop counting as in flight. */
async function attempt(ids: string[]) {
  try {
    await hooks.write(ids);
  } catch (e) {
    for (const id of ids) markDirty(id);
    throw e;
  } finally {
    for (const id of ids) inFlight.delete(id);
  }
}

/** Writes the queued personas, then tells the store which ones landed. */
async function writeRecords(snapshotRevision: number) {
  const ids = takeDirty();
  await attempt(ids);
  savedRevision = snapshotRevision;
  hooks.written(ids);
}

/** Write out every pending change now, e.g. before shutdown. */
export async function drain() {
  if (timer) clearTimeout(timer);
  timer = null;
  while (savedRevision !== revision) await flush();
}
