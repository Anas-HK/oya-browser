/**
 * Asks the person whether an agent may save a download, as a warning dialog: an agent cannot
 * click a Save As dialog, so without this its download would stall unseen. Allow is remembered
 * for the site in that profile, beside its camera and notification grants, and "Forget site
 * permissions" clears it; Block is never remembered, so a mis-click never stops every later download.
 * A file that can run or install something is asked about every time, whatever was remembered.
 */
import type { DownloadItem, MessageBoxOptions, MessageBoxReturnValue, WebContents } from 'electron';
import type { AppServices } from '../app/services.ts';
import { BLOCK_OR_ALLOW, REMEMBERED } from '../app/media-prompts.ts';
import { RUNNABLE_FILE } from './constants.ts';
import { plainName } from './repository.ts';

/** The services the prompt uses: the dialog, the remembered grants, and the window a tab is in. */
type Deps = Pick<AppServices, 'electron' | 'sitePermissions'> & Partial<Pick<AppServices, 'windows'>>;

/** The button that means yes; Block, at 0, is what Enter and Escape choose. */
const ALLOW = 1;

/** What Allow means for a file that can run: it is asked about every time. */
const ASKED_EVERY_TIME = 'This file can run on your computer, so you are asked every time.';

/** The warning: which site, which file (named as it will be saved), where it goes, and what Allow means. */
export function agentSavePrompt(origin: string, filename: string): MessageBoxOptions {
  const name = plainName(filename);
  return {
    type: 'warning',
    noLink: true,
    message: `Allow agents to save files from ${origin}?`,
    detail: `An agent is downloading “${name}”. Allow saves it to your Downloads folder; Block cancels it. ${RUNNABLE_FILE.test(name) ? ASKED_EVERY_TIME : REMEMBERED}`,
    ...BLOCK_OR_ALLOW,
  };
}

/** The person's answers to agents' downloads, one dialog per site at a time. */
export class AgentSaves {
  /** A question still open, by profile and site, so a burst of downloads asks once. */
  private readonly asking = new Map<string, Promise<boolean>>();
  /** The dialog, the grants and the windows. */
  private readonly deps: Deps;

  /** `deps` gives the dialog, the grants and the windows. */
  constructor(deps: Deps) {
    this.deps = deps;
  }

  /**
   * Whether the agent on `contents` may save `item` in `partition`: yes at once when the site was allowed and the
   * file cannot run. The same file asked for again while its question is open shares that one answer, but a file
   * that can run never does: its bytes may differ from the one the person is looking at, so each is asked alone.
   */
  allowed(contents: WebContents, item: DownloadItem, partition: string): Promise<boolean> {
    const origin = rememberable(item) ? (siteOf(contents.getURL()) ?? siteOf(item.getURL())) : undefined;
    if (origin && this.deps.sitePermissions.has(partition, origin, 'agent-downloads')) return Promise.resolve(true);
    if (!rememberable(item)) return this.ask(contents, item, partition);
    const key = JSON.stringify([partition, siteOf(contents.getURL()) ?? item.getURL(), item.getFilename()]);
    const open =
      this.asking.get(key) ?? this.ask(contents, item, partition, origin).finally(() => this.asking.delete(key));
    this.asking.set(key, open);
    return open;
  }

  /** Shows the warning over the tab's window and remembers an Allow for a real site. */
  private async ask(contents: WebContents, item: DownloadItem, partition: string, origin?: string): Promise<boolean> {
    const site = origin ?? siteOf(contents.getURL()) ?? siteOf(item.getURL()) ?? 'this page';
    const options = agentSavePrompt(site, item.getFilename());
    const { response } = await this.show(contents, options);
    if (response === ALLOW && origin) this.deps.sitePermissions.grant(partition, origin, ['agent-downloads']);
    return response === ALLOW;
  }

  /** Shows `options` over the window `contents` is in; never passes Electron a destroyed or missing window. */
  private show(contents: WebContents, options: MessageBoxOptions): Promise<MessageBoxReturnValue> {
    const window = this.deps.windows?.ownerOfContents(contents)?.shell.window;
    const dialog = this.deps.electron.dialog;
    return window && !window.isDestroyed() ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options);
  }
}

/** Whether an Allow for `item` may be remembered or answer for it: never for a file that can run. */
const rememberable = (item: DownloadItem): boolean => !RUNNABLE_FILE.test(plainName(item.getFilename()));

/** The web origin of `url`, or undefined for one with none (a blank tab, data:, blob: of an opaque page). */
function siteOf(url: string): string | undefined {
  try {
    const origin = new URL(url).origin;
    return origin === 'null' ? undefined : origin;
  } catch {
    return undefined;
  }
}
