/** Connection-specific ownership of real and reserved CDP targets, including replay handoff. */
import { createHash } from 'node:crypto';
import type { AppServices } from './services.ts';
import type { Tab } from '../tabs/types.ts';
import type { AppNativeBrowser } from './native-browser.ts';
import { InitialPage } from './initial-page.ts';
import { coldPolicy } from './native-contexts.ts';
import { DEFAULT_BROWSER_CONTEXT } from './constants.ts';
import { whenProtected } from '../tabs/load.ts';
import { isWebAddress, NOT_A_WEB_ADDRESS } from '../tabs/navigation.ts';

/** Reuse browser authorization before tab creation and again when asynchronous protection settles. */
interface PageOwner {
  /** Main process services. */
  deps: AppServices;
  /** Exact private context registry. */
  contexts: AppNativeBrowser['contexts'];
  /** Opaque tab identities shared by the backend connections. */
  ids: WeakMap<Tab, string>;
  /** Human control must still permit this operation. */
  check(): void;
  /** Get the protected tab's id or reject stale ownership. */
  ready(tab: Tab): string;
  /** A disconnected or hidden target cannot be handed off. */
  observable(tab: Tab): boolean;
}

/** Own a first-page reservation and the tab references that this connection actually created. */
export class NativePages {
  /** Creation is serialized by the native queue. */
  first?: InitialPage;
  /** Other connections and discovered targets never qualify for handoff. */
  private readonly created = new WeakSet<Tab>();
  /** Access to the exact browser connection's authorization. */
  private readonly owner: PageOwner;
  /** Browser services, including window ownership. */
  private readonly deps: AppServices;
  /** Never instantiate a second private context registry. */
  constructor(owner: PageOwner) {
    this.owner = owner;
    this.deps = owner.deps;
  }
  /** Tab creation keeps the existing persona/egress/protection setup path. */
  async open(url: string, context?: string, announce?: () => void): Promise<string> {
    this.owner.check();
    if (!isWebAddress(url)) throw Error(NOT_A_WEB_ADDRESS);
    if (!context || context === DEFAULT_BROWSER_CONTEXT)
      return this.readyOpened(this.opened(this.deps.tabs.openForAutomation(url)));
    const install = coldPolicy(this.owner.contexts.get(context));
    if (install && announce && url === 'about:blank') return this.openFirst(context, install, announce);
    install?.();
    return this.openPrivate(url, context);
  }
  /** No page exists until the owner's requested policy has been validated and installed. */
  private async openFirst(context: string, install: (zone?: string) => void, announce: () => void) {
    const page = (this.first = new InitialPage(context));
    try {
      return await this.protect(page, announce, install);
    } finally {
      this.first = undefined;
      page.finish();
      if (this.owner.contexts.list().includes(context)) announce();
    }
  }
  /** A disconnect or change in control during negotiation cannot create a renderer. */
  private async protect(page: InitialPage, announce: () => void, install: (zone?: string) => void) {
    const zone = await page.negotiate(announce);
    this.owner.check();
    const context = page.target.browserContextId!;
    this.owner.contexts.get(context);
    install(zone);
    return this.openPrivate(page.target.url, context, page.target.targetId);
  }
  /** Resolve the connection's exact session again before binding the reserved target id. */
  private async openPrivate(url: string, context: string, reserved?: string) {
    const session = this.owner.contexts.get(context);
    const tab = this.opened(this.deps.tabs.createTab(url, true, undefined, session));
    if (reserved) this.owner.ids.set(tab, reserved);
    const target = await this.readyOpened(tab);
    this.created.add(tab);
    return target;
  }
  /** Confirm the live native owner and exact page at handoff, before any action or ownership change. */
  ownsReplayTab(id: number, hash: string): boolean {
    if (this.deps.config.values.provider !== 'oya-cloud' || this.deps.tabs.activeTabId !== id) return false;
    const tab = this.deps.tabs.find(id);
    if (!tab || !this.created.has(tab) || !this.owner.observable(tab)) return false;
    const contents = tab.view.webContents;
    if (!this.owner.contexts.id(contents.session)) return false;
    return createHash('sha256').update(contents.getURL()).digest('hex') === hash;
  }
  /** Resolve the newly created tab through global window ownership. */
  private opened(id: number | null): Tab {
    const tab = this.deps.windows!.allTabs().find((candidate) => candidate.id === id);
    if (!tab) throw Error('Native tab creation failed');
    return tab;
  }
  /** Failed setup does not strand an inaccessible remote-created tab. */
  private async readyOpened(tab: Tab): Promise<string> {
    try {
      await whenProtected(tab);
      await this.deps.actions.waitForTabReady(tab);
      return this.owner.ready(tab);
    } catch (error) {
      this.deps.windows!.owner(tab.id)?.tabs.closeTab(tab.id, { keepOne: false });
      throw error;
    }
  }
}
