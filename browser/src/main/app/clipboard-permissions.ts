/** Combined clipboard consent belongs to one focused, human-controlled desktop document. */
import type { PermissionCheckHandlerHandlerDetails, PermissionRequest, WebContents } from 'electron';
import type { AppServices } from './services.ts';
import { ALLOW_MEDIA_CHOICE } from './constants.ts';
import { mediaOrigin } from './media-gate.ts';
import { mediaBinding, mediaOwner, sameMediaBinding } from './media-owner.ts';
import { clipboardPrompt } from './media-prompts.ts';
import { desktopRuntime } from './runtime.ts';

/** The same window registry and consent queue used by the device prompts. */
type Deps = Pick<AppServices, 'mediaPermissions' | 'config' | 'persona' | 'windows' | 'tabs' | 'shell'>;

/** A permission check may lack a requesting document, in which case it cannot match. */
type Frame = Pick<PermissionCheckHandlerHandlerDetails, 'isMainFrame' | 'requestingUrl'>;

/** Stored only while this exact page is alive, including when it is in a background tab. */
interface Decision {
  /** The HTTPS origin shown in the dialog, without a path or query. */
  site: string;
  /** Block also settles later polls silently. */
  allowed: boolean;
  /** Focus and human ownership are required separately whenever the site uses this choice. */
  sameDocument(): boolean;
}

/** A pending answer also has to survive the dialog and its queue. */
interface Pending extends Pick<Decision, 'site' | 'sameDocument'> {
  /** Checks foreground ownership, navigation and Forget while the request waits. */
  current(): boolean;
}

/** No clipboard bytes or persistent site preferences enter this service. */
export class ClipboardPermissions {
  /** One choice per live tab, never shared with another tab on the same site. */
  private decisions = new WeakMap<WebContents, Decision>();
  /** Forget cancels earlier prompts without cancelling a later retry from the same page. */
  private revision = 0;
  /** Each transfer invalidates only that tab's outstanding requests. */
  private readonly moves = new WeakMap<WebContents, number>();
  /** Resolve current ownership even when a tab moves to another window. */
  private readonly deps: Deps;

  /** Share the main process's existing gate and native dialog. */
  constructor(deps: Deps) {
    this.deps = deps;
  }

  /** Enumerate live decisions for the profile's Forget menu, even while the library has focus. */
  origins(partition: string): string[] {
    if (partition !== this.deps.persona.partitionName()) return [];
    const tabs = this.deps.windows?.allTabs() ?? this.deps.tabs.list;
    return tabs.flatMap(({ view }) => {
      const choice = this.choice(view.webContents);
      return choice ? [choice.site] : [];
    });
  }

  /** Forget also invalidates dialog responses and requests already queued for this profile. */
  forget(partition: string): void {
    if (partition !== this.deps.persona.partitionName()) return;
    this.revision++;
    this.decisions = new WeakMap();
  }

  /** Transferring the live page back to its old window must never restore its prior consent. */
  moved(contents: WebContents): void {
    this.decisions.delete(contents);
    this.moves.set(contents, (this.moves.get(contents) ?? 0) + 1);
  }

  /** Separate requests on either side of a reset or move, even at the same URL. */
  private version(contents: WebContents): string {
    return `${this.revision}:${this.moves.get(contents) ?? 0}`;
  }

  /** Permission queries never prompt and must match both the native origin and requesting frame. */
  check(contents: WebContents | null, origin: string, details: Frame): boolean {
    if (!contents) return false;
    const site = this.site(contents, details);
    return !!site && site === mediaOrigin(origin) && this.answer(contents, site) === true;
  }

  /** A new request always checks eligibility before consulting a previous decision. */
  async request(contents: WebContents, details: PermissionRequest): Promise<boolean> {
    const site = this.site(contents, details);
    if (!site) return false;
    return this.answer(contents, site) ?? this.prompt(contents, site);
  }

  /** Ignore decisions made in a different window, session, profile or committed document. */
  private choice(contents: WebContents): Decision | undefined {
    const choice = this.decisions.get(contents);
    return choice?.sameDocument() ? choice : undefined;
  }

  /** Only an absent decision may trigger a prompt. */
  private answer(contents: WebContents, site: string): boolean | undefined {
    const choice = this.choice(contents);
    return choice?.site === site ? choice.allowed : undefined;
  }

  /** Only a secure top-level page can ask, even when a frame shares its origin. */
  private site(contents: WebContents, details: Frame): string | null {
    if (!contents || details?.isMainFrame !== true || !this.focused(contents)) return null;
    return this.deps.mediaPermissions.gate.eligible(contents, details.requestingUrl);
  }

  /** Selection alone can describe a background window or a page behind the address bar. */
  private focused(contents: WebContents): boolean {
    if (!desktopRuntime(this.deps.config) || contents.isDestroyed() || contents.isCrashed()) return false;
    const window = mediaOwner(this.deps, contents)?.shell.window;
    return !!window?.isFocused() && contents.isFocused();
  }

  /** A cancelled navigation leaves the document intact. Even a same-URL commit replaces it. */
  private documentGuard(contents: WebContents): () => boolean {
    const { gate } = this.deps.mediaPermissions;
    const document = gate.documentOf(contents);
    const epoch = this.deps.persona.policyEpoch;
    const before = mediaBinding(this.deps, contents);
    const live = () => !contents.isDestroyed() && !contents.isCrashed();
    const same = () => gate.documentOf(contents) === document && this.deps.persona.policyEpoch === epoch;
    return () => live() && same() && sameMediaBinding(this.deps, contents, before);
  }

  /** An outstanding dialog is stricter than a settled choice. Starting navigation invalidates its answer. */
  private async prompt(contents: WebContents, site: string): Promise<boolean> {
    const { gate } = this.deps.mediaPermissions;
    const revision = this.version(contents);
    const guard = gate.guard(contents, site);
    const sameDocument = this.documentGuard(contents);
    const current = () => revision === this.version(contents) && guard() && this.focused(contents) && sameDocument();
    const key = gate.decisionKey(contents, site, [`clipboard:${gate.documentOf(contents)}:${revision}`]);
    const ask = () => this.ask(contents, { site, current, sameDocument });
    return (await gate.locked(current, ask, key)) && current();
  }

  /** A rejected dialog is a failed request, never a saved Block. */
  private async ask(contents: WebContents, pending: Pending): Promise<boolean> {
    const { site, sameDocument } = pending;
    const previous = this.answer(contents, site);
    if (previous !== undefined) return previous;
    const { gate } = this.deps.mediaPermissions;
    const allowed = await gate.allowedBy(clipboardPrompt(site), ALLOW_MEDIA_CHOICE, contents);
    if (!pending.current()) return false;
    this.decisions.set(contents, { site, allowed, sameDocument });
    return allowed;
  }
}
