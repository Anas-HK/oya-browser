/** Save each desktop tab strip independently and restore once the original persona's cookies are ready. */
import type { AppServices } from '../app/services.ts';
import type { JsonFile } from '../app/json-file.ts';
import { reopenable, setPinned } from './tab-order.ts';
import { readSession, saveSession, type SavedSession, type SavedStrip } from './saved-session.ts';
import { SESSION_SAVE_DELAY_MS } from './constants.ts';

export type { SavedSession } from './saved-session.ts';

/** Production windows have concrete local tab managers. A single-window host can supply just its own. */
type Deps = Pick<AppServices, 'tabs' | 'persona' | 'shell' | 'governance' | 'windows' | 'callGuard'>;

/** Replace only this window's startup page after its selection is mounted. */
function openStrip(tabs: AppServices['tabs'], strip: SavedStrip): number {
  const starts = tabs.list.filter((tab) => tab.home).map((tab) => tab.id);
  const ids = strip.urls.map((url) => tabs.createTab(url, false));
  const active = ids[strip.active];
  tabs.activateTab(active);
  for (const id of starts) tabs.closeTab(id);
  markPins(tabs, ids.slice(0, strip.pinned ?? 0));
  return active;
}

/** These tabs already lead the strip. Mark the whole block before repainting once. */
function markPins(tabs: AppServices['tabs'], ids: number[]): void {
  for (const id of ids) {
    const tab = tabs.find(id);
    if (tab) tab.pinned = true;
  }
  if (ids.length) tabs.sendTabList();
}

/** Commit each recovered address only after its view exists. The remainder stays valid on disk. */
function appendPage(tabs: AppServices['tabs'], strip: SavedStrip): void {
  const id = tabs.createTab(strip.urls[0], false);
  strip.urls.shift();
  strip.active = Math.max(0, strip.active - 1);
  if (!strip.pinned) return;
  strip.pinned--;
  setPinned(tabs, id, true);
}

/** If the host cannot allocate another view, keep the rest for the next paint or restart. */
function recoverPages(tabs: AppServices['tabs'], pending: SavedStrip[]): void {
  try {
    while (pending.length) {
      while (pending[0].urls.length) appendPage(tabs, pending[0]);
      pending.shift();
    }
  } catch {
    console.warn('[tabs] Some pages could not reopen. Keeping them in the saved session.');
  }
}

/** Prefer the initial strip, then a surviving normal window even if another one currently has agent focus. */
function recoveryTarget(initial: Deps): Deps | undefined {
  const usable = ({ shell }: Deps) => shell.alive() && shell.browsingMode;
  if (!initial.windows || usable(initial)) return initial;
  return initial.windows.normalWindows().find((scope) => usable(scope) && scope.shell.window?.isVisible());
}

/** Owns the debounced save, the final quit snapshot and one restore attempt per launch. */
export class SessionTabs {
  /** Shared services, including the normal-window registry. */
  private readonly deps: Deps;
  /** Atomic, owner-only session storage. */
  private readonly file: JsonFile<SavedSession>;
  /** Pending save while a strip is changing. */
  private timer?: ReturnType<typeof setTimeout>;
  /** Reconnects must never duplicate pages or overwrite a person's own new session. */
  private restored = false;
  /** Once quit is committed, close notifications describe teardown, not browsing. */
  private frozen = false;

  /** Failed groups stay recoverable, including across quit, until a surviving shell is ready. */
  private readonly pending: SavedStrip[] = [];
  /** Stale restore callbacks and pending pages must never reach another partition. */
  private restoring?: string;

  /** Keep time and disk ownership here so callers only signal changes or request a flush. */
  constructor(deps: Deps, file: JsonFile<SavedSession>) {
    this.deps = deps;
    this.file = file;
  }

  /** Coalesce ordinary edits. A cancelled OS shutdown can resume saving after the guard lapses. */
  changed(): void {
    clearTimeout(this.timer);
    if (this.frozen && this.deps.callGuard?.committed) return;
    this.timer = setTimeout(() => this.flush(), SESSION_SAVE_DELAY_MS);
    this.timer.unref?.();
  }

  /** Never persist a bulk close or let the startup page erase a session still waiting for cookies. */
  flush(): void {
    clearTimeout(this.timer);
    const quitting = !!this.deps.callGuard?.committed;
    if ((this.frozen && quitting) || this.deps.governance.configuration || !this.deps.tabs.list.length) return;
    this.frozen = quitting;
    const saved = saveSession(this.deps, this.pendingForProfile());
    if (!this.restored && 'urls' in saved && !saved.urls.length) return;
    this.restored = true;
    this.file.write(saved);
  }

  /** Reuse the initial shell for the last focused normal window. Painting must not block authentication. */
  restore(): void {
    if (this.restored || !this.restorable()) return;
    this.restored = true;
    this.restoring = this.deps.persona.partitionName();
    const [first, ...others] = readSession(this.file.read(), this.restoring);
    if (!first) return;
    const initial = this.deps.windows?.current ?? this.deps;
    openStrip(initial.tabs, first);
    for (const strip of others) this.restoreWindow(initial, strip);
  }

  /** A profile switch or an address already typed by the person takes precedence over disk. */
  private restorable(): boolean {
    const { tabs, shell, governance } = this.deps;
    return !governance.configuration && !!shell.browsingMode && !tabs.list.some((tab) => reopenable(tab));
  }

  /** Every completed paint can provide a destination for an earlier failed window. */
  private restoreWindow(initial: Deps, strip: SavedStrip): void {
    const { windows } = this.deps;
    if (!windows) return this.recover(initial, strip);
    const open = (scope: AppServices) => openStrip(scope.tabs, strip);
    const painted = windows.restoreWindow(open, () => this.sameSession());
    void painted.then(
      () => this.recover(initial),
      () => this.recover(initial, strip),
    );
  }

  /** Never send pages to a hidden window that may itself fail and destroy them. */
  private recover(initial: Deps, failed?: SavedStrip): void {
    if (!this.sameSession()) return;
    if (failed) this.pending.push(failed);
    const target = recoveryTarget(initial);
    if (target) recoverPages(target.tabs, this.pending);
  }

  /** Include deferred recoveries in saves while waiting for a visible destination. */
  private pendingForProfile(): SavedStrip[] {
    if (this.deps.persona.partitionName() !== this.restoring) this.pending.length = 0;
    return this.pending;
  }

  /** Expire in-flight paints on shutdown, profile switch or a newly enforced policy. */
  private sameSession(): boolean {
    const { governance, callGuard, persona } = this.deps;
    return !governance.configuration && !callGuard?.committed && persona.partitionName() === this.restoring;
  }
}
