/** Window-scoped password operations. Only the isolated top-frame grant may return a stored secret. */
import type { LoginCommand, LoginList, LoginReply, LoginEdit } from '../../shared/personal-logins.ts';
import type { AppServices } from '../app/services.ts';
import type { Tab } from '../tabs/types.ts';
import { loginOwner, selected } from './access.ts';
import { OFFER_TIMEOUT_MS } from './constants.ts';
import { loginLabel, LoginError, upsert, type Login } from './entries.ts';
import { LoginDocuments } from './documents.ts';
import { LoginFill } from './fill.ts';
import { watchSignIn } from './offers.ts';
import { Selection } from './selection.ts';
import type { LoginStore } from './store.ts';

export { LoginStore } from './store.ts';
export { AUTOMATION_PAUSED } from './constants.ts';

/** Every action on a previously displayed list presents the same ticket. */
type Action = Extract<LoginCommand, { /** Scope of the original consent. */ ticket: string }>;

/** A site picker only ever sees this site's accounts, even after an edit. */
function visibleLogins(selection: Selection, rows: Login[]): LoginList {
  const { ticket, origin } = selection;
  const visible = rows.filter((row) => !origin || row.origin === origin);
  return { ticket, origin, rows: visible.map(loginLabel) };
}

/** Edits may neither copy a secret to a new site nor affect a hidden row. */
function edited(rows: Login[], entry: LoginEdit, origin?: string): Login[] {
  if (origin && entry?.origin !== origin) throw new LoginError('invalid');
  return upsert(rows, entry);
}

/** Personal desktop credentials have no server, CSV, sync or general-purpose read path. */
export class PersonalLogins {
  /** Shared browser window registry. */
  private readonly root: AppServices;
  /** Repository exclusively owns durable state. */
  private readonly store: LoginStore;
  /** No cross-window consent or shared plaintext cache. */
  private readonly sessions = new Map<AppServices, Selection>();
  /** Isolated preload delivery is deliberately separate from the shell API. */
  private readonly fill: LoginFill;
  /** Record which documents were exposed to script-capable automation. */
  readonly documents: LoginDocuments;

  /** Build once in the main process. */
  constructor(root: AppServices, store: LoginStore) {
    this.root = root;
    this.store = store;
    this.fill = new LoginFill(root.electron.ipcMain, store);
    this.documents = new LoginDocuments(root.control);
  }

  /** All routes to automation and recording share the same guard. */
  get protected(): boolean {
    return this.fill.exposed.active;
  }

  /** Dialog content from an exposed page belongs only to the person. */
  protects(page: import('electron').WebContents): boolean {
    return this.fill.exposed.has(page);
  }

  /** Security changes revoke even settings drafts immediately. */
  sync(): void {
    for (const session of this.sessions.values()) session.recheck();
  }

  /** Explicit sign-out revokes every window before switching accounts. */
  reset(): void {
    for (const session of this.sessions.values()) session.close();
  }

  /** Attach once to a native page. Resolve its actual owning window at gesture time. */
  watch(tab: Tab): void {
    this.documents.watch(tab.view.webContents);
    watchSignIn(this.root, tab, (scope) => this.offer(scope));
  }

  /** A hint does not retain a password, force a save or disturb another dialog. */
  private offer(scope: AppServices): void {
    if (this.sessions.has(scope)) return;
    try {
      const reply = this.open(scope, true, OFFER_TIMEOUT_MS);
      scope.shell.send('personal-login-offer', reply);
    } catch {
      // A failed optional prompt must not affect browsing.
    }
  }

  /** Translate errors to fixed codes, never paths, native messages or passwords. */
  async run(scope: AppServices, command: LoginCommand): Promise<LoginReply> {
    try {
      return await this.dispatch(scope, command);
    } catch (error) {
      return { error: error instanceof LoginError ? error.code : 'storage' };
    }
  }

  /** Reject an unrecognized shell call before touching any saved entry. */
  private dispatch(scope: AppServices, command: LoginCommand): LoginReply | Promise<LoginReply> {
    if (command?.op === 'manage' || command?.op === 'pick') return this.open(scope, command.op === 'pick');
    const session = this.sessions.get(scope);
    if (!session || !command || !('ticket' in command)) throw new LoginError('stale');
    session.require(command.ticket);
    if (command.op === 'dismiss') return this.dismiss(session);
    if (command.op === 'fill') return this.submit(session, command.id);
    return this.change(session, command);
  }

  /** A new view replaces any outstanding ticket in this window only. */
  private open(scope: AppServices, picker: boolean, timeout?: number): LoginList {
    this.sessions.get(scope)?.close();
    const owner = loginOwner(scope);
    if (picker) selected(scope);
    const snapshot = this.store.read(owner);
    const session = new Selection(scope, owner, snapshot.revision, picker, timeout);
    this.track(session);
    return visibleLogins(session, snapshot.rows);
  }

  /** Every native cancellation removes this view before sending the renderer its invalidation. */
  private track(session: Selection): void {
    this.sessions.set(session.scope, session);
    session.signal.signal.addEventListener('abort', () => this.closed(session), { once: true });
    session.require(session.ticket);
  }

  /** An unrelated close event must not clear a replacement dialog's inputs. */
  private closed(session: Selection): void {
    this.sessions.delete(session.scope);
    session.scope.shell.send('personal-login-closed', session.ticket);
  }

  /** End a fill only after the isolated recipient confirms it. */
  private async submit(session: Selection, id: string): Promise<LoginReply> {
    await this.fill.send(session, id);
    return this.dismiss(session);
  }

  /** Discard a prompt without touching storage. */
  private dismiss(session: Selection): LoginReply {
    session.close();
    return { done: true };
  }

  /** Never merge across stale versions or permit a site picker to delete an unrelated login. */
  private change(session: Selection, command: Action): LoginList {
    const { owner, revision } = session;
    const rows = this.changedRows(session, command);
    session.require(session.ticket);
    const saved = this.store.write(owner, revision, rows);
    session.revision = saved.revision;
    return visibleLogins(session, rows);
  }

  /** Reopen the file to reject concurrent changes before computing a replacement. */
  private changedRows(session: Selection, command: Action): Login[] {
    const { owner, revision, origin } = session;
    const snapshot = this.store.read(owner);
    if (snapshot.revision !== revision) throw new LoginError('stale');
    if (command.op === 'save') return edited(snapshot.rows, command.entry, origin);
    if (command.op === 'remove') return this.remove(snapshot.rows, command.id, origin);
    throw new LoginError('invalid');
  }

  /** Only management can remove credentials. */
  private remove(rows: Login[], id: string, origin?: string): Login[] {
    if (origin || !rows.some((row) => row.id === id)) throw new LoginError('invalid');
    return rows.filter((row) => row.id !== id);
  }
}
