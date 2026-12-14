/**
 * The person's downloads, as Chrome keeps them: a file a page the person may use
 * downloads goes straight to the Downloads folder (no save dialog), and the
 * Downloads page lists it with its progress, per profile. A download from a page an
 * agent drives is staged in the temp folder while the person is asked whether the
 * agent may save it (an agent cannot use a Save As dialog, so one would only stall);
 * it reaches Downloads and the list only once they allow it. Agents' browser contexts have their own
 * download policy (native-downloads/) and are never installed here.
 */
import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import type { DownloadItem, Session, WebContents } from 'electron';
import type { AppServices } from '../app/services.ts';
import type { JsonFile } from '../app/json-file.ts';
import type { DownloadEntry } from '../../shared/library.ts';
import { DOWNLOADS_KEPT, PROGRESS_INTERVAL_MS } from './constants.ts';
import { claimPath, fileExists, removeFiles, settleStaged, stagingPath } from './repository.ts';

/** The services downloads use: the Downloads folder and shell, and which profile is shown. */
type Deps = Pick<AppServices, 'electron' | 'persona'>;

/** A download as kept on disk: what the page shows, plus where it was saved and for which profile. */
export interface StoredDownload extends DownloadEntry {
  /** The saved file; never sent to the shell. */
  path: string;
  /** The profile's partition it was downloaded in. */
  partition: string;
}

/** The person's downloads and the sessions that report them. */
export class Downloads {
  /** Hears every change, so open Downloads pages redraw. */
  changed: () => void = () => {};
  /** Hears the page a download started from, so a tab opened only to download can close, as in Chrome. */
  started: (contents: WebContents) => void = () => {};
  /**
   * Whether the person may use the page a download started from. Only then is it saved
   * without asking: from a page an agent drives, `mayAgentSave` asks first, so a person
   * still confirms every file an agent would write to their disk.
   */
  mayAutoSave: (contents: WebContents) => boolean = () => false;
  /** Whether the person lets the agent on `contents` save `item` in `partition`. Refuses until main wires the prompt. */
  mayAgentSave: (contents: WebContents, item: DownloadItem, partition: string) => Promise<boolean> = async () => false;
  /**
   * Hears each download as it is listed, with the page it came from, so the window that page is in can show it.
   * Told before `started`, which may close that page: a tab opened only to download is gone right after.
   */
  listedFrom: (id: string, contents: WebContents | undefined) => void = () => {};
  /** Every kept download, newest first, across profiles. */
  private entries: StoredDownload[];
  /** Sessions already reporting here. */
  private readonly installed = new WeakSet<Session>();
  /** The page each download came from, until it is listed. */
  private readonly sources = new WeakMap<DownloadItem, WebContents>();
  /** The pending progress save, so arriving bytes write at most once per interval. */
  private pending?: ReturnType<typeof setTimeout>;
  /** The Downloads folder, the shell and the profile. */
  private readonly deps: Deps;
  /** The list's file. */
  private readonly file: JsonFile<StoredDownload[]>;

  /** Reads the list; a download still running when the app quit is interrupted now. */
  constructor(deps: Deps, file: JsonFile<StoredDownload[]>) {
    this.deps = deps;
    this.file = file;
    const kept = file.read();
    this.entries = (Array.isArray(kept) ? kept : []).filter(isStoredDownload).map(settled);
  }

  /** Saves `session`'s downloads to the Downloads folder and lists them under `partition`. */
  install(session: Session, partition: string): void {
    if (this.installed.has(session)) return;
    this.installed.add(session);
    session.on('will-download', (_event, item, contents) => {
      this.sources.set(item, contents);
      if (!this.mayAutoSave(contents)) return this.hold(item, contents, partition);
      this.start(item, partition);
      this.started(contents);
    });
  }

  /** The shown profile's downloads, newest first, without where they were saved. */
  list(): DownloadEntry[] {
    const partition = this.deps.persona.partitionName();
    return this.entries.filter((e) => e.partition === partition).map(({ path: _p, partition: _q, ...e }) => e);
  }

  /** Opens a saved file with its app; false when it is not saved or is gone. */
  open(id: string): boolean {
    const entry = this.saved(id);
    if (entry) void this.deps.electron.shell.openPath(entry.path);
    return !!entry;
  }

  /** Shows a saved file in its folder; false when it is not saved or is gone. */
  reveal(id: string): boolean {
    const entry = this.saved(id);
    if (entry) this.deps.electron.shell.showItemInFolder(entry.path);
    return !!entry;
  }

  /** Takes a download off the list (its file stays). */
  forget(id: string): void {
    this.entries = this.entries.filter((e) => e.id !== id || e.state === 'progressing');
    this.flush();
  }

  /** Clears the shown profile's finished downloads off the list (their files stay). */
  clear(): void {
    const partition = this.deps.persona.partitionName();
    this.entries = this.entries.filter((e) => e.partition !== partition || e.state === 'progressing');
    this.flush();
  }

  /** The shown profile's saved download `id`, when its file is still there. */
  private saved(id: string): StoredDownload | undefined {
    const entry = this.entries.find((e) => e.id === id && e.partition === this.deps.persona.partitionName());
    return entry?.state === 'completed' && fileExists(entry.path) ? entry : undefined;
  }

  /** A page started a download: save it in the Downloads folder under a free name, and list it. */
  private start(item: DownloadItem, partition: string): void {
    const path = claimPath(this.deps.electron.app.getPath('downloads'), item.getFilename());
    item.setSavePath(path);
    const entry = this.listed(item, path, partition);
    item.on('updated', () => this.update(entry, item));
    item.once('done', (_event, state) => this.finish(entry, item, state));
  }

  /**
   * A page an agent drives started a download: it saves to a staging file at once (setting a path is what keeps
   * Electron's Save As away, and the bytes keep coming, so a one-time file is not lost while the person reads),
   * then the person is asked. Refused, it is cancelled or its staged file removed; nothing is listed.
   */
  private hold(item: DownloadItem, contents: WebContents, partition: string): void {
    const staged = stagingPath(this.deps.electron.app.getPath('temp'));
    item.setSavePath(staged);
    let ended: string | undefined;
    item.once('done', (_event, state) => (ended = state));
    const deny = () => refuse(item, staged, !!ended);
    const answered = (allowed: boolean) => (allowed ? this.adopt(item, { staged, partition }, () => ended) : deny());
    // No free name in Downloads, or the question failed: the download is refused rather than left staged.
    void this.mayAgentSave(contents, item, partition).then(answered).catch(deny);
  }

  /**
   * The person allowed a held download: list it under a free name in Downloads, where it moves once it ends.
   * The agent's tab stays open: it is the agent's, and a download-only tab closing is for the person's tabs.
   */
  private adopt(item: DownloadItem, at: Staged, ended: () => string | undefined): void {
    const path = claimPath(this.deps.electron.app.getPath('downloads'), item.getFilename());
    const entry = this.listed(item, path, at.partition);
    const end = (state: string) => this.finish(entry, item, settleStaged(at.staged, path, state));
    const state = ended();
    if (state) return end(state);
    item.on('updated', () => this.update(entry, item));
    item.once('done', (_event, done) => end(done));
  }

  /** Puts a download saving at `path` at the top of the list, titled `title` (the chosen file's name by default). */
  private listed(item: DownloadItem, path: string, partition: string, title = basename(path)): StoredDownload {
    const entry: StoredDownload = { ...newDownload(item, title), id: randomUUID(), path, partition };
    this.entries = [entry, ...this.entries].slice(0, DOWNLOADS_KEPT);
    this.flush();
    this.listedFrom(entry.id, this.sources.get(item));
    return entry;
  }

  /**
   * Bytes arrived: told at most once per interval. Never changes the state: Electron reports a
   * resumable pause as `interrupted` while the download goes on, and only `done` says how it ended.
   */
  private update(entry: StoredDownload, item: DownloadItem): void {
    Object.assign(entry, bytes(item));
    this.pending ??= setTimeout(() => this.flush(), PROGRESS_INTERVAL_MS);
  }

  /** The download ended: saved, cancelled or failed, told at once. */
  private finish(entry: StoredDownload, item: DownloadItem, state: string): void {
    Object.assign(entry, bytes(item), {
      state: state === 'completed' || state === 'cancelled' ? state : 'interrupted',
    });
    this.flush();
  }

  /** Writes the list and tells the pages. */
  private flush(): void {
    clearTimeout(this.pending);
    this.pending = undefined;
    this.file.write(this.entries);
    this.changed();
  }
}

/** A held download the person refused: cancelled if still coming, and its staged file removed either way. */
function refuse(item: DownloadItem, staged: string, ended: boolean): void {
  if (ended) return removeFiles(staged);
  item.once('done', () => removeFiles(staged));
  item.cancel();
}

/** Where a held download is staged, and the profile it belongs to. */
interface Staged {
  /** The temp file it is saving to until it ends. */
  staged: string;
  /** The profile's partition it was downloaded in. */
  partition: string;
}

/** A new download as the page shows it: its file name `title`, where it came from, now. */
function newDownload(item: DownloadItem, title: string): DownloadEntry {
  // A data: address carries the whole file: keep only its scheme.
  const url = item.getURL().startsWith('data:') ? 'data:' : item.getURL();
  return { id: '', url, title, time: Date.now(), state: 'progressing', ...bytes(item) };
}

/** The bytes saved so far and the size. */
const bytes = (item: DownloadItem): Pick<DownloadEntry, 'received' | 'total'> => ({
  received: item.getReceivedBytes(),
  total: item.getTotalBytes(),
});

/** Whether a kept entry has what the list needs: a file read back is untrusted. */
function isStoredDownload(e: unknown): e is StoredDownload {
  const d = e as StoredDownload;
  return !!d && typeof d.id === 'string' && typeof d.path === 'string' && typeof d.partition === 'string';
}

/** A download the app quit during did not finish. */
const settled = (e: StoredDownload): StoredDownload => (e.state === 'progressing' ? { ...e, state: 'interrupted' } : e);
