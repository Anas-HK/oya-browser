/** One short-lived password view per shell. Never put the entered password into observable state. */
import type { LoginCommand, LoginList, LoginFailure, LoginReply, LoginEdit } from '../../../shared/personal-logins.ts';
import { ViewModel } from '../../core/view-model.ts';
import type { OyaBrowser } from '../../core/bridge.ts';

/** Password operations are separate from server imports and profile sync. */
type Bridge = Pick<
  OyaBrowser,
  'personalLogins' | 'onPersonalLoginClosed' | 'onPersonalLoginOffer' | 'showOverlay' | 'hideOverlay'
>;

/** No secrets in this snapshot, including while a form is open. */
interface State {
  /** Management, a user-opened picker or an optional manual save prompt. */
  mode: 'manage' | 'pick' | 'offer' | null;
  /** Only after the native page is behind the dialog. */
  visible: boolean;
  /** Main-confirmed accounts for this scope. */
  list?: LoginList;
  /** Stable reasons never include native error details. */
  error?: LoginFailure;
  /** Prevent duplicate clicks until main responds. */
  busy: boolean;
  /** Reopen a fresh form on every explicit edit. */
  editor?: 'add' | 'edit' | 'delete';
  /** A failed password change must never turn into an implicit keep-old-password retry. */
  reenter: boolean;
  /** Opaque id of the account being edited or deleted. */
  id?: string;
}

/** Resetting a draft must also clear a prior error and any account selection. */
const CLEAR = { reenter: false, editor: undefined, id: undefined, error: undefined, busy: false };
/** A hidden view retains neither metadata nor a pending action. */
const CLOSED: State = { mode: null, list: undefined, visible: false, ...CLEAR };

/** Trusted UI owns explicit consent. Main owns the lifetime and validates every operation. */
export class PasswordViewModel extends ViewModel<State> {
  /** Isolated bridge of this window. */
  private readonly bridge: Bridge;
  /** Late IPC replies cannot reopen an abandoned view. */
  private generation = 0;
  /** Finish an in-flight show before removing a native overlay. */
  private overlay = Promise.resolve();

  /** Automatic offers are already bound to a specific document and expire in main. */
  constructor(bridge: Bridge) {
    super(CLOSED);
    this.bridge = bridge;
    this.own(bridge.onPersonalLoginClosed((ticket) => this.revoked(ticket)));
    this.own(bridge.onPersonalLoginOffer((list) => this.offer(list)));
    this.own(() => this.close());
  }

  /** Management opens only while Settings is actually showing Logins & sync. */
  async open(mode: 'manage' | 'pick'): Promise<void> {
    this.close();
    const generation = this.generation;
    this.set({ mode, busy: true });
    const reply = await this.request({ op: mode });
    if (generation !== this.generation) return this.discard(reply);
    this.receive(reply);
    if (mode === 'pick') await this.draw(true);
  }

  /** Invitations cannot displace another active interaction. */
  private offer(list: LoginList): void {
    if (this.state.mode) return this.discard(list);
    this.generation++;
    this.set({ ...CLOSED, mode: 'offer', list });
    void this.draw(true);
  }

  /** Serialize the browser view detach/attach operations across fast dismissal or navigation. */
  private draw(show: boolean): Promise<void> {
    const generation = this.generation;
    if (!show) this.set({ visible: false });
    this.overlay = this.overlay
      .then(() => this.toggle(show, generation))
      .catch(() => {
        if (show && this.generation === generation) this.close();
      });
    return this.overlay;
  }

  /** Only show the dialog after the native page view has been successfully removed. */
  private async toggle(show: boolean, generation: number): Promise<void> {
    if (!show) return this.bridge.hideOverlay('passwords');
    if (generation !== this.generation) return;
    await this.bridge.showOverlay('passwords');
    if (generation === this.generation) this.set({ visible: true });
  }

  /** Remove forms on timeout, focus loss or profile change, including when Settings stays visible. */
  private revoked(ticket: string): void {
    if (ticket !== this.state.list?.ticket) return;
    const settings = this.state.mode === 'manage';
    this.hide();
    if (settings) this.set({ mode: 'manage', error: 'stale' });
  }

  /** Escape, Not now, section changes and window disposal all abandon the ticket. */
  close(): void {
    const { list } = this.state;
    this.hide();
    if (list) this.discard(list);
  }

  /** Never hide an unrelated shell overlay. */
  private hide(): void {
    const { mode } = this.state;
    this.generation++;
    this.set(CLOSED);
    if (mode === 'pick' || mode === 'offer') void this.draw(false);
  }

  /** Revoke a stale response without affecting the new session. */
  private discard(reply: LoginReply): void {
    if ('ticket' in reply) void this.request({ op: 'dismiss', ticket: reply.ticket });
  }

  /** Only metadata and the desired action are shared with the form. */
  edit(editor?: State['editor'], id?: string): void {
    if (!this.state.busy) this.set({ ...CLEAR, editor, id });
  }

  /** Send the uncontrolled form's value only once, on the person's submit. */
  save(entry: LoginEdit): void {
    const ticket = this.state.list?.ticket;
    if (!ticket || this.state.busy || (this.state.reenter && !entry.password)) return;
    if (entry.id && entry.password) this.set({ reenter: true });
    void this.act({ op: 'save', ticket, entry });
  }

  /** A separate confirmation step is required for every deletion. */
  remove(): void {
    const { list, id, editor } = this.state;
    if (list && id && editor === 'delete') void this.act({ op: 'remove', ticket: list.ticket, id });
  }

  /** Restore the real page before asking its isolated preload to find a visible login field. */
  async fill(id: string): Promise<void> {
    const { list, mode, busy } = this.state;
    if (!list || mode !== 'pick' || busy) return;
    this.set({ busy: true });
    await this.draw(false);
    if (list !== this.state.list) return;
    await this.sendFill(list, id);
  }
  /** Reopen the same consent UI only if main reports the original target could not accept input. */
  private async sendFill(list: LoginList, id: string): Promise<void> {
    const reply = await this.request({ op: 'fill', ticket: list.ticket, id });
    if (list !== this.state.list) return;
    this.receive(reply);
    if ('error' in reply) await this.draw(true);
  }

  /** Only show results in the view which initiated this change. */
  private async act(command: LoginCommand): Promise<void> {
    if (this.state.busy) return;
    const generation = this.generation;
    this.set({ busy: true });
    const reply = await this.request(command);
    if (generation !== this.generation) return;
    if ('ticket' in reply && this.state.mode !== 'manage') return this.close();
    this.receive(reply);
  }

  /** A locked vault or stale context must not leave old accounts and editable controls on screen. */
  private receive(reply: LoginReply): void {
    if ('done' in reply) return this.hide();
    if ('ticket' in reply) return this.set({ ...CLEAR, list: reply });
    const error = reply.error;
    if (['invalid', 'duplicate', 'limit', 'target'].includes(error)) return this.set({ busy: false, error });
    if (this.state.list) this.discard(this.state.list);
    this.set({ ...CLEAR, list: undefined, error });
  }

  /** Unavailable bridges return ordinary UI errors without displaying exception data. */
  private async request(command: LoginCommand): Promise<LoginReply> {
    try {
      return await this.bridge.personalLogins(command);
    } catch {
      return { error: 'unavailable' };
    }
  }
}
