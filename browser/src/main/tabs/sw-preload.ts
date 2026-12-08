/**
 * Stock Electron's service workers answer navigator.userAgentData as plain "Chromium", without the
 * "Google Chrome" brand the page carries; a detector that samples a worker (CreepJS does) sees a
 * mismatch. Electron registers a preload per session for service workers through registerPreloadScript,
 * but it takes a file path, not source. This writes the source to one file per session (reused on
 * reconfiguration unless the source itself changed), and keeps the registration id so a change
 * unregisters the old one before registering the new.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Session } from 'electron';
import { PRIVATE_FILE_MODE } from '../app/constants.ts';
import { SW_PRELOAD_HASH_CHARS } from './constants.ts';

/** What this instance knows about one session's current registration. */
interface SwRegistration {
  /** The `registerPreloadScript` id, for a later unregister. */
  id: string;
  /** Hash of the source currently on disk; a second install with the same hash is a no-op. */
  hash: string;
  /** The file path registered, to delete on a persona change (best effort). */
  file: string;
}

/**
 * The SW preload runs in a sandboxed context, not the worker's own scope, so a patch written to
 * `self` there would never reach the worker's navigator. `contextBridge.executeInMainWorld` is the
 * only bridge Electron offers between a SW preload and its worker's main world; this template calls
 * it with a function whose body is the baked worker source.
 */
function preloadFile(source: string): string {
  return `const { contextBridge } = require('electron');
try { contextBridge.executeInMainWorld({ func: new Function(${JSON.stringify(source)}) }); } catch (e) { console.error('[oya-sw-preload]', e); }
`;
}

/** Install the stock service-worker preload for sessions whose policy carries a worker source. */
export class StockSwPreload {
  /** Current registration per session, by hash. */
  private readonly installed = new WeakMap<Session, SwRegistration>();
  /** Where to write the preload files; cached because userData may change before `whenReady`. */
  private readonly dir: () => string;

  /** `dir` names the directory where preload files live; it is read lazily. */
  constructor(dir: () => string) {
    this.dir = dir;
  }

  /** Register `source` for `session`; a second call with the same source keeps the current file. */
  install(session: Session, source: string): void {
    const hash = crypto.createHash('sha256').update(source).digest('hex').slice(0, SW_PRELOAD_HASH_CHARS);
    const current = this.installed.get(session);
    if (current?.hash === hash) return;
    const file = this.write(hash, source);
    if (current) this.unregister(session, current);
    const id = session.registerPreloadScript({ type: 'service-worker', filePath: file });
    this.installed.set(session, { id, hash, file });
  }

  /** Write the preload file; the directory is created once, lazily. */
  private write(hash: string, source: string): string {
    const dir = this.dir();
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {}
    const file = path.join(dir, `sw-${hash}.js`);
    fs.writeFileSync(file, preloadFile(source), { mode: PRIVATE_FILE_MODE });
    return file;
  }

  /** Unregister and best-effort delete the old file; a failure to delete is never fatal. */
  private unregister(session: Session, prev: SwRegistration): void {
    try {
      session.unregisterPreloadScript(prev.id);
    } catch {}
    try {
      fs.unlinkSync(prev.file);
    } catch {}
  }
}
