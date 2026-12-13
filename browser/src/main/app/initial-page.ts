/** Negotiate the first blank private target before its immutable native renderer starts. */
import { randomUUID } from 'node:crypto';
import { PRIVATE_STARTUP_MS } from './constants.ts';
import { requestedZone } from './cdp-passthrough.ts';
import type { NativeTarget } from '../native-front-door/index.ts';

/** One connection-local reservation. No browser operations are served from this descriptor. */
export class InitialPage {
  /** Reuse this opaque target identity for the real page. */
  readonly target: NativeTarget;
  /** Only the first timezone or debugger resume ends negotiation. */
  private readonly setting = Promise.withResolvers<string | undefined>();
  /** All initialization commands wait for the real, protected target. */
  private readonly installed = Promise.withResolvers<void>();
  /** Bound abandoned debugger pauses. */
  private readonly timer = setTimeout(() => this.setting.resolve(undefined), PRIVATE_STARTUP_MS);

  /** A private blank page carries no shared profile data. */
  constructor(browserContextId: string) {
    this.target = { targetId: randomUUID(), type: 'page', browserContextId, url: 'about:blank', title: '' };
  }
  /** Reserve the target only until the real tab becomes visible. */
  include(tabs: NativeTarget[]) {
    return tabs.some((t) => t.targetId === this.target.targetId) ? tabs : [...tabs, this.target];
  }
  /** Recheck actual command parameters against native policy at normal dispatch after installation. */
  accept(target: string, method: string, params: Record<string, unknown>) {
    if (target !== this.target.targetId) return;
    if (method === 'Emulation.setTimezoneOverride' || method === 'Runtime.runIfWaitingForDebugger')
      this.setting.resolve(requestedZone(method, params));
    return this.installed.promise;
  }
  /** Announce only to this connection's waiting auto-attach client. */
  negotiate(announce: () => void) {
    announce();
    return this.setting.promise;
  }
  /** Unblock all waiters on cancellation too. Normal dispatch revalidates target ownership. */
  finish() {
    clearTimeout(this.timer);
    this.setting.resolve(undefined);
    this.installed.resolve();
  }
}
