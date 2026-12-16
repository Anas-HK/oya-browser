/** Hand off a single selected account to the active top-frame preload, once and only on demand. */
import { randomUUID } from 'node:crypto';
import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron';
import { LOGIN_FILL } from '../../shared/personal-logins.ts';
import { FILL_TIMEOUT_MS } from './constants.ts';
import type { LoginStore } from './store.ts';
import type { Selection } from './selection.ts';
import { LoginError } from './entries.ts';

/** Both IPC channels must originate in the exact native frame the person chose. */
type Sender = Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>;

/** Wait for the isolated preload to find an eligible form before opening the vault. */
interface Pending {
  /** Binds to the original account, document and local consent. */
  selection: Selection;
  /** A metadata id only, never a password. */
  id: string;
  /** Each request can return a password only once. */
  claimed: boolean;
  /** Cancel all observers and settle the shell call. */
  finish: (success: boolean) => void;
}

/** Prevent automation or recording from reading the document while it contains a filled password. */
class ExposedPages {
  /** An in-page navigation does not retire the current document. */
  private readonly pages = new Set<WebContents>();
  /** Hold the exclusion until the document actually leaves, even on failed acknowledgement. */
  hold(page: WebContents): void {
    if (this.pages.has(page)) return;
    this.pages.add(page);
    this.releaseOnDeparture(page);
  }
  /** A full commit retires the exposed document, unlike a location fragment change. */
  private releaseOnDeparture(page: WebContents): void {
    const clear = (): void => {
      this.pages.delete(page);
      page.removeListener('did-navigate', clear);
      page.removeListener('destroyed', clear);
    };
    page.once('did-navigate', clear);
    page.once('destroyed', clear);
  }
  /** Native page dialogs may also contain text copied from the filled form. */
  has(page: WebContents): boolean {
    return this.pages.has(page);
  }
  /** Changing tabs cannot make a filled background tab safe for an agent to read. */
  get active(): boolean {
    return this.pages.size > 0;
  }
}

/** The only IPC that can release a stored secret has no page-world binding. */
export class LoginFill {
  /** Read on claim to catch locked keychains and intervening edits. */
  private readonly store: LoginStore;
  /** Unpredictable one-use offers, each sent to just one frame. */
  private readonly waiting = new Map<string, Pending>();
  /** Separate from the short-lived shell prompt. */
  readonly exposed = new ExposedPages();

  /** Register shared app-wide listeners once, never once per tab. */
  constructor(ipc: IpcMain, store: LoginStore) {
    this.store = store;
    ipc.handle(LOGIN_FILL.claim, (event, token) => this.claim(event, token));
    ipc.on(LOGIN_FILL.finished, (event, token, ok) => this.complete(event, token, ok));
  }

  /** Only a validated picker can start a native request. */
  async send(selection: Selection, id: string): Promise<void> {
    const frame = selection.request?.source.frame;
    if (!frame || !selection.origin) throw new LoginError('target');
    const token = randomUUID();
    const result = this.wait(selection, id, token);
    this.prepare(selection, token);
    if (!(await result)) throw new LoginError('target');
  }

  /** Destroyed frames must fail the waiting operation without an unhandled send exception. */
  private prepare(selection: Selection, token: string): void {
    try {
      selection.request!.source.frame.send(LOGIN_FILL.request, token, selection.origin);
    } catch {
      this.waiting.get(token)?.finish(false);
    }
  }

  /** A renderer that leaves, hangs or never finds a usable input cannot retain a grant. */
  private wait(selection: Selection, id: string, token: string): Promise<boolean> {
    const result = Promise.withResolvers<boolean>();
    const stop = this.cancelOnTimeout(selection, token);
    const finish = (ok: boolean) => this.settle(token, stop, () => result.resolve(ok));
    this.waiting.set(token, { selection, id, claimed: false, finish });
    return result.promise;
  }

  /** Remove the pending grant before resolving a callback that might create another. */
  private settle(token: string, stop: () => void, resolve: () => void): void {
    stop();
    this.waiting.delete(token);
    resolve();
  }

  /** Release the timer and native cancellation listener on all paths. */
  private cancelOnTimeout(selection: Selection, token: string): () => void {
    const cancel = () => this.waiting.get(token)?.finish(false);
    const timer = setTimeout(cancel, FILL_TIMEOUT_MS);
    selection.signal.signal.addEventListener('abort', cancel);
    return () => {
      clearTimeout(timer);
      selection.signal.signal.removeEventListener('abort', cancel);
    };
  }

  /** Sender equality alone would accept a child frame or a replacement document. */
  private match(event: Sender, token: string): Pending | undefined {
    const pending = this.waiting.get(token);
    const source = pending?.selection.request?.source;
    if (!source || event.sender !== source.contents || event.senderFrame !== source.frame) return;
    if (event.sender.mainFrame === source.frame) return pending;
  }

  /** Never pass a native error or encrypted record to the page, even for forged calls. */
  private claim(event: Sender, token: string) {
    const grant = this.match(event, token);
    if (!grant || grant.claimed) return null;
    try {
      return this.once(grant, event.sender);
    } catch {
      grant.finish(false);
      return null;
    }
  }

  /** Consume consent before any keychain call could reenter the event loop. */
  private once(grant: Pending, page: WebContents) {
    grant.claimed = true;
    return this.release(grant, page);
  }

  /** Check again after opening the keychain: a system dialog may have changed window focus. */
  private release({ selection, id }: Pending, page: WebContents) {
    selection.require(selection.ticket);
    const snapshot = this.store.read(selection.owner);
    const row = snapshot.rows.find((item) => item.id === id && item.origin === selection.origin);
    selection.require(selection.ticket);
    if (!row || snapshot.revision !== selection.revision || selection.scope.overlays.names.size) return null;
    this.exposed.hold(page);
    return { origin: row.origin, username: row.username, password: row.password };
  }

  /** A negative acknowledgement may arrive before claim, for example on a registration form. */
  private complete(event: Sender, token: string, ok: unknown): void {
    const pending = this.match(event, token);
    pending?.finish(ok === true && pending.claimed);
  }
}
