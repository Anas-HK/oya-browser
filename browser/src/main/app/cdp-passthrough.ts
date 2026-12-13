/**
 * Page-session passthrough for the external CDP front door: standard page
 * methods the native layer cannot answer in a protocol-consistent way (frame,
 * context, node and loader ids that Playwright and Puppeteer correlate) go to
 * the exact tab's own debugger. Browser-wide state (targets, contexts,
 * cookies, downloads) stays native. Every call keeps the front door's target
 * ownership and human-control admission, refuses persona and browser-wide
 * methods, and opens only web addresses the egress rules allow.
 */
import { isDeepStrictEqual } from 'node:util';
import { nativePolicyZone, type NativePolicy } from '../native-policy/index.ts';
import type { Debugger, WebContents } from 'electron';
import { isWebAddress, NOT_A_WEB_ADDRESS } from '../tabs/navigation.ts';
import { nativeRuntimeMode } from '../native/index.ts';
import {
  NATIVE_RUNTIME_ATTACH,
  PASSTHROUGH_CDP_VERSION,
  PASSTHROUGH_DOMAINS,
  PASSTHROUGH_REFUSED,
  PASSTHROUGH_TARGET_METHODS,
} from './constants.ts';

/** Delivers one passed-through event: method, params and the child CDP session it came from ('' for the page). */
export type PassthroughSink = (method: string, params: Record<string, unknown>, child: string) => void;

/** Only settings the session has already installed can satisfy a client request. */
type Region = Pick<NativePolicy, 'locale' | 'timeZone'>;

/** What the passthrough needs from the app: the exact tab view and the egress rule. */
export interface PassthroughDeps {
  /** The view of an authorized target; throws when it is not one. */
  view(target: string): { /** The tab's page. */ webContents: WebContents };
  /** Only the settings installed on a private session owned by this connection. */
  privateRegion?(target: string): Region | undefined;
  /** Whether the egress rules allow opening this address. */
  allowedURL(url: string): boolean;
}

/**
 * Whether the door serves unmodified CDP clients: page passthrough and the browser's own profile.
 * OYA_CDP_PASSTHROUGH=0 restores the strict native door.
 */
export function clientCompatibility(): boolean {
  return process.env.OYA_CDP_PASSTHROUGH !== '0';
}

/** Whether `method` may pass through to a page's debugger at all; never when OYA_CDP_PASSTHROUGH=0. */
export function passesThrough(method: string, params: Record<string, unknown> = {}): boolean {
  if (!clientCompatibility()) return false;
  if (nativeRuntimeMode() && nativelyServed(method, params)) return false;
  const domain = method.split('.')[0];
  if (Object.hasOwn(PASSTHROUGH_REFUSED, method)) return true; // answered with its refusal below
  return PASSTHROUGH_DOMAINS.includes(domain) || PASSTHROUGH_TARGET_METHODS.includes(method);
}

/**
 * In the native Runtime mode: the methods the native runtime answers instead of the tab's debugger.
 * Isolated worlds go with Runtime, because a world the debugger made is one the native runtime cannot see.
 */
function nativelyServed(method: string, params: Record<string, unknown>): boolean {
  if (method.startsWith('Runtime.') || method === 'Page.createIsolatedWorld') return true;
  // A DOM method on a handle: only the runtime that issued the handle knows it.
  return method.startsWith('DOM.') && typeof params.objectId === 'string';
}

/**
 * In the native Runtime mode nothing can resume a paused worker (Runtime.runIfWaitingForDebugger
 * never reaches the debugger), so auto-attach neither pauses nor attaches workers. Only when
 * enabling: the engine rejects a filter that comes with autoAttach false.
 */
function attachParams(method: string, params: Record<string, unknown>): Record<string, unknown> {
  if (!nativeRuntimeMode() || method !== 'Target.setAutoAttach' || !params.autoAttach) return params;
  return { ...params, ...NATIVE_RUNTIME_ATTACH };
}

/**
 * Playwright sends the locale twice, once alongside an empty UA. Only the exact
 * requests already satisfied by the protected session can succeed without mutation.
 */
function matchesRegion(method: string, params: Record<string, unknown>, region: Region): boolean {
  if (method === 'Emulation.setUserAgentOverride')
    return isDeepStrictEqual(params, { userAgent: '', acceptLanguage: region.locale });
  if (method === 'Emulation.setLocaleOverride') return isDeepStrictEqual(params, { locale: region.locale });
  return requestedZone(method, params) === region.timeZone && !!region.timeZone;
}

/** Only accept a single explicit IANA setting. Invalid requests retain the ordinary persona refusal. */
export function requestedZone(method: string, params: Record<string, unknown>): string | undefined {
  if (method !== 'Emulation.setTimezoneOverride' || !isDeepStrictEqual(params, { timezoneId: params.timezoneId }))
    return;
  try {
    return nativePolicyZone(params.timezoneId);
  } catch {
    return;
  }
}

/** The refusal for a method or its params, or '' to let it through. */
function refusal(method: string, params: Record<string, unknown>, allowedURL: (url: string) => boolean): string {
  if (Object.hasOwn(PASSTHROUGH_REFUSED, method)) return PASSTHROUGH_REFUSED[method];
  const opens = method === 'Page.navigate' || (method === 'Fetch.continueRequest' && params.url !== undefined);
  if (!opens) return '';
  if (!isWebAddress(params.url)) return NOT_A_WEB_ADDRESS;
  return allowedURL(String(params.url)) ? '' : 'Blocked by this browser’s egress rules';
}

/** Replaces every quoted occurrence of `from` with `to` in a JSON-shaped value. */
function swapId<T>(value: T, from: string, to: string): T {
  if (!from || from === to || value === undefined) return value;
  return JSON.parse(JSON.stringify(value).split(`"${from}"`).join(`"${to}"`)) as T;
}

/**
 * How many connections hold each tab's debugger. The last one to leave detaches it: a debugger left
 * attached kept its domains and worker auto-attach on, so the page stayed observable as debugged,
 * and new workers stayed paused, after the client had gone.
 */
const holders = new WeakMap<Debugger, number>();

/** Drops one connection's hold on `dbg`, detaching it when no connection holds it any more. */
function letGo(dbg: Debugger): void {
  const left = (holders.get(dbg) ?? 1) - 1;
  if (left > 0) return void holders.set(dbg, left);
  holders.delete(dbg);
  try {
    if (dbg.isAttached()) dbg.detach();
  } catch {}
}

/** One connection's passthrough: id translation per tab, and debugger listeners it owns. */
export class CdpPassthrough {
  /** App lookups. */
  private readonly deps: PassthroughDeps;
  /** Each tab's CDP target id (its main frame id), keyed by the front door's target id. */
  private readonly cdpIds = new Map<string, string>();
  /** Debugger listeners this connection added, for cleanup. */
  private readonly listeners = new Set<() => void>();
  /** The tab debuggers this connection holds, released when it leaves. */
  private readonly held = new Set<Debugger>();

  /** Keeps the app lookups. */
  constructor(deps: PassthroughDeps) {
    this.deps = deps;
  }

  /** Sends one command to the exact tab's debugger, translating the main frame id both ways. */
  async send(target: string, method: string, params: Record<string, unknown>, child = ''): Promise<unknown> {
    const why = refusal(method, params, this.deps.allowedURL);
    if (why && !child && this.alreadyApplied(target, method, params)) return {};
    if (why) throw Error(why);
    const dbg = this.debugger(target);
    const cdpId = await this.cdpId(target, dbg);
    const sent = swapId(attachParams(method, params), target, cdpId);
    const result = await dbg.sendCommand(method, sent, child || undefined);
    return swapId(result, cdpId, target);
  }

  /** A protected private page may acknowledge an idempotent request without touching its debugger. */
  private alreadyApplied(target: string, method: string, params: Record<string, unknown>): boolean {
    if (!clientCompatibility() || !method.startsWith('Emulation.')) return false;
    const region = this.deps.privateRegion?.(target);
    return !!region && matchesRegion(method, params, region);
  }

  /** Forwards the tab's debugger events to `emit` until the returned stop is called. */
  watch(target: string, emit: PassthroughSink): () => void {
    const dbg = this.debugger(target);
    void this.cdpId(target, dbg).catch(() => {});
    const listener = (_e: unknown, method: string, params: Record<string, unknown>, child?: string): void =>
      emit(method, swapId(params, this.cdpIds.get(target) ?? '', target), child ?? '');
    dbg.on('message', listener);
    const stop = (): void => void dbg.off('message', listener);
    this.listeners.add(stop);
    return () => (stop(), this.listeners.delete(stop));
  }

  /** Removes every debugger listener this connection added and lets go of the debuggers it held. */
  dispose(): void {
    for (const stop of this.listeners) stop();
    this.listeners.clear();
    for (const dbg of this.held) letGo(dbg);
    this.held.clear();
  }

  /** The exact tab's debugger, attached. */
  private debugger(target: string): Debugger {
    const contents = this.deps.view(target).webContents;
    if (contents.isDestroyed()) throw Error('Target is closed');
    if (!contents.debugger.isAttached()) contents.debugger.attach(PASSTHROUGH_CDP_VERSION);
    return this.hold(contents.debugger);
  }

  /** Counts this connection among the debugger's holders, once. */
  private hold(dbg: Debugger): Debugger {
    if (this.held.has(dbg)) return dbg;
    this.held.add(dbg);
    holders.set(dbg, (holders.get(dbg) ?? 0) + 1);
    return dbg;
  }

  /** The tab's CDP target id, read once from its own debugger. */
  private async cdpId(target: string, dbg: Debugger): Promise<string> {
    if (!this.cdpIds.has(target)) {
      const { targetInfo } = (await dbg.sendCommand('Target.getTargetInfo')) as TargetInfoReply;
      this.cdpIds.set(target, targetInfo.targetId);
    }
    return this.cdpIds.get(target)!;
  }
}

/** The part of Target.getTargetInfo the id translation reads. */
interface TargetInfoReply {
  /** The tab's own target. */
  targetInfo: {
    /** Its CDP id, which is also its main frame's id. */
    targetId: string;
  };
}
