/** Short-lived shell selections revoke permanently on focus, ownership or document transitions. */
import { randomUUID } from 'node:crypto';
import type { AppServices } from '../app/services.ts';
import { PasskeyRequest } from '../app/passkey-request.ts';
import { EDIT_TIMEOUT_MS } from './constants.ts';
import { human, loginOwner, selected } from './access.ts';
import { LoginError, site } from './entries.ts';
import type { LoginOwner } from './store.ts';

/** One management list or page picker, never a decrypted secret cache. */
export class Selection {
  /** Unpredictable, single-window identity of this specific user interaction. */
  readonly ticket = randomUUID();
  /** Only this desktop window can act on its selection. */
  readonly scope: AppServices;
  /** File identity at the time the account labels were shown. */
  readonly owner: LoginOwner;
  /** Reject an intervening edit in any other window. */
  revision: string;
  /** Exact requesting page when this is a fill or save offer. */
  readonly request?: PasskeyRequest;
  /** Bound origin for a site-specific picker. */
  readonly origin?: string;
  /** A switch back to the same profile still revokes pending operations. */
  private readonly epoch: symbol;
  /** Lifetime shared by the native listeners, UI and pending fill. */
  readonly signal = new AbortController();

  /** Start only after the keychain has returned a readable snapshot. */
  constructor(scope: AppServices, owner: LoginOwner, revision: string, picker: boolean, timeout = EDIT_TIMEOUT_MS) {
    this.scope = scope;
    this.owner = owner;
    this.epoch = scope.persona.policyEpoch;
    this.revision = revision;
    if (picker) this.request = new PasskeyRequest(scope, selected(scope));
    this.origin = this.request && site(this.request.source.contents.getURL());
    this.watch(timeout);
  }

  /** Scope switches, backgrounding or subsequent main-frame navigation end the entire operation. */
  private watch(timeout: number): void {
    const win = this.scope.shell.window!;
    win.once('blur', this.close);
    win.once('closed', this.close);
    const timer = setTimeout(this.close, timeout);
    const stop = this.scope.control.subscribe(this.recheck);
    this.watchPage();
    this.signal.signal.addEventListener('abort', () => this.cleanup(timer, stop), { once: true });
  }

  /** PasskeyRequest already tracks native frame destruction, window movement and tab selection. */
  private watchPage(): void {
    if (!this.request) return;
    this.request.controller.signal.addEventListener('abort', this.close, { once: true });
    this.request.source.contents.on('did-start-navigation', this.navigate);
    this.request.source.contents.on('did-navigate-in-page', this.inPage);
  }

  /** Even a same-document route change invalidates a fill proposal. */
  private readonly navigate = ({
    isMainFrame,
  }: {
    /** Electron's authoritative frame flag. */ isMainFrame: boolean;
  }): void => {
    if (isMainFrame) this.close();
  };

  /** Handle fragment and History API commits on platforms without a preceding start event. */
  private readonly inPage = (_event: unknown, _url: string, main: boolean): void => {
    if (main) this.close();
  };

  /** Unsubscribe before the window is released, including timer cancellation on early close. */
  private cleanup(timer: ReturnType<typeof setTimeout>, stop: () => void): void {
    clearTimeout(timer);
    stop();
    this.scope.shell.window?.removeListener('blur', this.close);
    this.scope.shell.window?.removeListener('closed', this.close);
    this.request?.source.contents.removeListener('did-start-navigation', this.navigate);
    this.request?.source.contents.removeListener('did-navigate-in-page', this.inPage);
    this.request?.dispose();
  }

  /** Resolve all effects against the actual account, foreground window and original frame again. */
  require(ticket: string): void {
    if (ticket !== this.ticket || this.signal.signal.aborted) throw new LoginError('stale');
    const live = loginOwner(this.scope);
    if (this.epoch !== this.scope.persona.policyEpoch) throw new LoginError('stale');
    if (live.account !== this.owner.account || live.partition !== this.owner.partition) throw new LoginError('stale');
    if (this.request && (!this.request.current() || this.request.source.frame !== selected(this.scope).frame))
      throw new LoginError('stale');
    if (this.request && site(this.request.source.contents.getURL()) !== this.origin) throw new LoginError('stale');
  }

  /** Proactively clear account labels and unsaved fields on loss of local control. */
  readonly recheck = (): void => {
    if (!human(this.scope) || this.epoch !== this.scope.persona.policyEpoch) this.close();
  };

  /** The same idempotent cancellation path serves dismissal, timeout and native revocation. */
  readonly close = (): void => this.signal.abort();
}
