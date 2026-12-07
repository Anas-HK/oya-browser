/** Return a completed Google sign-in to browser chrome without interrupting OAuth callbacks. */
import type { BrowserWindow } from 'electron';
import type { AppServices } from '../app/services.ts';
import type { Tab } from './types.ts';
import { GoogleAppLoad } from './google-app-load.ts';

/** The normal tab path supplies the same persona, cookies and protection as every other page. */
type Deps = Pick<AppServices, 'tabs' | 'shell' | 'control' | 'agentTab'>;
/** Exact HTTPS origins prevent a lookalike or callback URL from triggering the handoff. */
export function isGoogleSignIn(raw: string): boolean {
  const url = URL.parse(raw);
  return !!url && url.origin === 'https://accounts.google.com' && !url.username && !url.password;
}
/** Only the actual mailbox, never an OAuth callback or a link mentioning Gmail. */
export function isGmailMailbox(raw: string): boolean {
  const url = URL.parse(raw);
  return (
    !!url &&
    url.origin === 'https://mail.google.com' &&
    url.pathname.startsWith('/mail/') &&
    !url.username &&
    !url.password
  );
}
/** Completed first-party app documents, not arbitrary Google or OAuth callback pages. */
export function isGoogleAppDestination(raw: string): boolean {
  if (isGmailMailbox(raw)) return true;
  const url = URL.parse(raw);
  if (!url || url.username || url.password) return false;
  return (
    url.origin === 'https://calendar.google.com' &&
    (url.pathname === '/calendar' || url.pathname.startsWith('/calendar/'))
  );
}
/** A staged app must remain on the same approved product as its verified popup. */
function matchesDestination(destination: string, source: string): boolean {
  return isGoogleAppDestination(destination) && new URL(destination).origin === new URL(source).origin;
}
/** A loaded app tab waiting to replace its popup, and the address the popup was on when it was staged. */
type Held = {
  /** The staged app tab. */
  tab: Tab;
  /** The popup's address at staging, for the same-app re-check. */
  source: string;
};
/** A single popup's completion watcher; a failed handoff leaves the original login intact. */
export class GmailPopup {
  /** Browser services, not page-provided callbacks. */
  private readonly deps: Deps;
  /** The live sign-in window. */
  private readonly window: BrowserWindow;
  /** Where the sign-in started, for normal tab return ordering. */
  private readonly openerId: number;
  /** A popup must actually visit Google sign-in first. */
  private signingIn: boolean;
  /** At most one automatic handoff; duplicate load events cannot multiply tabs. */
  private attempted = false;
  /** Stops hearing control changes; called once the popup closes or hands off. */
  private unsubscribe: () => void = () => {};
  /** A loaded app tab held back while automation ran; it replaces the popup on the first free control change. */
  private waiting?: Held;
  /** Observe committed pages only; never cancel or replay a verification request. */
  constructor(deps: Deps, window: BrowserWindow, openerId: number, initialUrl: string) {
    this.deps = deps;
    this.window = window;
    this.openerId = openerId;
    this.signingIn = isGoogleSignIn(initialUrl);
    this.observe();
  }
  /** Observe the popup without cancelling or replaying its navigation. */
  private observe(): void {
    const window = this.window;
    window.webContents.on('did-navigate', (_event, url) => {
      this.signingIn ||= isGoogleSignIn(url);
    });
    window.webContents.on('dom-ready', () => void this.loaded());
    window.webContents.on('did-finish-load', () => void this.loaded());
    this.listen();
    window.webContents.once('destroyed', () => this.closed());
  }
  /**
   * Retry on every control and claim change: the mailbox can finish loading while a local command runs or an agent
   * holds the popup's tab, and without a retry it stayed in the popup for good.
   */
  private listen(): void {
    const offs = [this.deps.control, this.deps.agentTab].map((source) => source.subscribe(() => void this.loaded()));
    this.unsubscribe = () => offs.forEach((off) => off());
  }
  /**
   * Whether nobody else drives the page, so moving the person's mailbox cannot surprise anyone. Not `interactive`:
   * offline that is false while any local client (an idle IDE or agent connection) is attached, and the mailbox
   * then stayed in the sign-in popup. A running command, a handoff or an agent the server granted still wait.
   */
  private free(): boolean {
    const { control, agentTab } = this.deps;
    const state = control.snapshot();
    return !state.busy && !control.localInFlight && (!state.connected || agentTab.humanMay(this.popupTabId()));
  }
  /** The popup's own strip tab: an agent lane that claimed it keeps it. */
  private popupTabId(): number | null {
    return this.deps.tabs.list.find((entry) => entry.window === this.window)?.id ?? null;
  }
  /** The person closed the popup: stop listening, and drop a tab that was waiting to replace it. */
  private closed(): void {
    this.unsubscribe();
    if (this.waiting) this.discard(this.waiting.tab);
  }
  /** Verification remains a real window until a supported Google app document has finished loading. */
  private async loaded(): Promise<void> {
    if (this.waiting && this.free()) return this.resume(this.waiting);
    if (this.window.isDestroyed() || this.attempted || !this.free()) return;
    const url = this.window.webContents.getURL();
    this.signingIn ||= isGoogleSignIn(url);
    if (!this.signingIn || !isGoogleAppDestination(url)) return;
    this.attempted = true;
    await this.handoff(url).catch(() => {});
  }
  /** Stage the app in the background; a failure must not destroy the verified session. */
  private async handoff(url: string): Promise<void> {
    const tab = this.deps.tabs.find(this.deps.tabs.createTab(url, false, undefined, this.window.webContents.session));
    if (!tab) return;
    tab.openerId = this.openerId;
    const load = new GoogleAppLoad(tab, () => this.canFinish(tab, url));
    await load
      .wait()
      .then(() => this.finish(tab, url))
      .catch(() => this.discard(tab));
  }
  /** A staged failure is disposable; the original verified popup is not. */
  private discard(tab: Tab): void {
    if (this.deps.tabs.find(tab.id)) this.deps.tabs.closeTab(tab.id, { keepOne: false });
  }
  /** Only a protected, loaded app can replace the popup; changed or closed windows are left alone. */
  private finish(tab: Tab, source: string): void {
    if (!this.canFinish(tab, source)) return this.discard(tab);
    // Held, not discarded: a script sending commands faster than Gmail loads would otherwise churn a tab per gap.
    if (!this.free()) return void (this.waiting = { tab, source });
    this.unsubscribe();
    this.replace(tab);
  }
  /** Control is free again: finish the held handoff, re-checking both windows first. */
  private resume(waiting: Held): void {
    this.waiting = undefined;
    this.finish(waiting.tab, waiting.source);
  }
  /** Show the staged tab in the popup's place and close the popup. */
  private replace(tab: Tab): void {
    const { tabs, shell } = this.deps;
    const popup = tabs.list.find((entry) => entry.window === this.window);
    if (tabs.activeTabId === popup?.id) tabs.activateTab(tab.id);
    if (tabs.activeTabId === tab.id) shell.window?.show();
    this.window.close();
  }
  /**
   * Re-check both windows after asynchronous protection and loading, including redirects back to sign-in.
   * The popup only has to still be on the same app: Gmail rewrites its own address once it loads
   * (/mail/u/0/ becomes /mail/u/0/#inbox), and an exact match lost that race, so the mailbox stayed in the popup.
   */
  private canFinish(tab: Tab, source: string): boolean {
    return (
      !this.window.isDestroyed() &&
      matchesDestination(this.window.webContents.getURL(), source) &&
      this.deps.tabs.find(tab.id) === tab &&
      tab.protection === 'protected' &&
      !tab.loadError &&
      matchesDestination(tab.view.webContents.getURL(), source)
    );
  }
}
