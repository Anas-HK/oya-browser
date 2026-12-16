/** A handoff cannot undo page-world listeners. Only a fresh document loaded after detachment may fill. */
import type { WebContents } from 'electron';
import type { DesktopControl, ControlSnapshot } from '../control/control-state.ts';

/** One app-wide observer fences every window, including background pages exposed to a local client. */
export class LoginDocuments {
  /** Rotated on control changes that allow automation, never on a human-only tab switch. */
  private epoch = Symbol();
  /** Commits are eligible only if their navigation began under the same human control interval. */
  private readonly clean = new WeakMap<WebContents, symbol>();
  /** Grants are suspended throughout automated ownership, including local commands without a CDP client. */
  private automated = false;

  /** Lifetime matches DesktopControl. A connected local client can target more than the selected page. */
  constructor(control: DesktopControl) {
    const changed = (state: ControlSnapshot) => {
      this.automated = !!state.localClients || !!control.localInFlight || state.mode === 'agent';
      if (this.automated) this.epoch = Symbol();
    };
    changed(control.snapshot());
    control.subscribe(changed);
  }

  /** Require a genuine top-level document load. Fragment or History API updates cannot clear the fence. */
  watch(page: WebContents): void {
    let pending: symbol | undefined;
    page.on('did-start-navigation', (event) => {
      if (event.isMainFrame && !event.isSameDocument) pending = this.automated ? undefined : this.epoch;
    });
    page.on('did-navigate', () => {
      this.commit(page, pending);
      pending = undefined;
    });
  }

  /** Ignore a navigation that started before the last automation handoff. */
  private commit(page: WebContents, pending?: symbol): void {
    if (pending === this.epoch) this.clean.set(page, pending);
    else this.clean.delete(page);
  }

  /** Reject a document exposed before the current human control period, even after a switch back. */
  fresh(page: WebContents): boolean {
    return !this.automated && this.clean.get(page) === this.epoch;
  }
}
