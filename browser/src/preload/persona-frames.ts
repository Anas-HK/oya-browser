/**
 * Stock Electron (desktop) never runs this preload in a child frame's initial empty document, so a
 * src-less iframe, or one read before its first navigation commits, showed the runtime's own
 * window.chrome, brands and toString to the page. The persona source calls the runner made here
 * whenever the page may have added a frame (anonymity/stealth.js buildChildFramesBody); it runs
 * the same source in every child frame it has not seen yet, synchronously and outside the page's CSP.
 *
 * Frames are found two ways. Electron's frame tree stops at the first cross-process child
 * (`firstChild`/`nextSibling` answer null there), so a same-process frame after an ad or a
 * third-party widget would be missed; each frame element in the document is therefore also
 * resolved through `getFrameForSelector`. The tree walk still covers frames inside shadow roots.
 *
 * Limits: an iframe inside a shadow root that comes after a cross-process frame is reached by
 * neither (selectors do not pierce shadow roots, and stock Electron has no other way from an element
 * to its WebFrame). A frame in a shadow root inserted in the same call as a light-DOM frame waits
 * for the next sync.
 */
import type { WebFrame } from 'electron';

/** The elements that own a child frame. */
const FRAME_OWNERS = 'iframe, frame, object';

/** The source as a child frame runs it: the runner's parameter exists and is undefined there. */
export function childSource(source: string, param: string): string {
  return `(function(${param}){${source}})()`;
}

/** A selector only `element` matches: its child-index path from the root element. */
export function pathSelector(element: Element): string {
  const steps: string[] = [];
  for (let at: Element | null = element; at?.parentElement; at = at.parentElement) {
    steps.unshift(`:nth-child(${Array.prototype.indexOf.call(at.parentElement.children, at) + 1})`);
  }
  return [':root', ...steps].join(' > ');
}

/**
 * Each frame runs once, by frame token; a frame that later navigates gets the preload as usual.
 * Every frame run is remembered and its subtree walked on each sync: CreepJS nests frames inside a
 * frame still on its initial document, and the walk from the root stops at a cross-process child.
 */
class FrameRunner {
  /** Frames already run, by token; each subtree is walked again on every sync. */
  private readonly known = new Map<string, WebFrame>();
  /** Owner elements already resolved; the DOM is shared with the page, the set is not. */
  private readonly owners = new WeakSet<Element>();
  /** This preload's frame. */
  private readonly root: WebFrame;
  /** This frame's document, as the preload's isolated world sees it. */
  private readonly doc: Document;
  /** What each child frame runs. */
  private readonly code: string;

  /** `root` is this preload's frame, `code` what each child runs. */
  constructor(root: WebFrame, doc: Document, code: string) {
    [this.root, this.doc, this.code] = [root, doc, code];
  }

  /**
   * Run every child frame not seen yet. When the document's own owners account for the change,
   * that is the whole sync: walking every known subtree on each insertion made inserting n frames
   * cost n squared. Only a change the owners do not explain (a frame nested in a child, or in a
   * shadow root) walks the trees.
   */
  sync(): void {
    let found = false;
    for (const owner of Array.from(this.doc.querySelectorAll(FRAME_OWNERS))) found = this.owner(owner) || found;
    if (found) return;
    this.walk(this.root);
    for (const [token, frame] of this.known) this.below(token, frame);
  }

  /**
   * Resolve an owner element to its frame. Remembered only once it has one: an <object> gets its
   * frame later, and a cross-process frame resolves to nothing until it comes back in process.
   */
  private owner(element: Element): boolean {
    if (this.owners.has(element)) return false;
    const frame = this.root.getFrameForSelector(pathSelector(element));
    if (!frame) return false;
    this.owners.add(element);
    this.run(frame);
    return true;
  }

  /** Walk below a frame run before; one that is gone is forgotten. */
  private below(token: string, frame: WebFrame): void {
    try {
      this.walk(frame);
    } catch {
      this.known.delete(token);
    }
  }

  /** Electron's tree, as far as it goes. */
  private walk(frame: WebFrame): void {
    for (let child = frame.firstChild; child; child = child.nextSibling) {
      this.run(child);
      this.walk(child);
    }
  }

  /** Run once; a rejection (frame gone, out of process) stays silent, the page must not see it. */
  private run(frame: WebFrame): void {
    if (this.known.has(frame.frameToken)) return;
    this.known.set(frame.frameToken, frame);
    frame.executeJavaScript(this.code).catch(() => {});
  }
}

/** The runner the persona source receives: errors are swallowed so a page never sees one. */
export function personaFrames(root: WebFrame, doc: Document, source: string, param: string): () => void {
  const runner = new FrameRunner(root, doc, childSource(source, param));
  return () => {
    try {
      runner.sync();
    } catch {}
  };
}
