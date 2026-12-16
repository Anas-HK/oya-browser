/** Production window registry with disposable native windows for movement and session tests. */
import { BrowserWindows } from '../../../src/main/windows/index.ts';
import { mainCtx, FakeWindow } from './main-ctx.cjs';

/** Fake native lifecycle and independent screen positions, without any OS windows. */
class Window extends FakeWindow {
  /** Reflect hidden construction for preparation tests. */
  constructor(options = {}) {
    super();
    this.shown = options.show !== false;
  }
  /** Failed preparation discards its hidden native host. */
  destroy() {
    this.destroyed = true;
    this.emit('closed');
  }
  /** Track the fake window on a multi-monitor desktop. */
  position = { x: 0, y: 0 };
  /** Deliver the native focus event. */
  focus() {
    this.emit('focus');
  }
  /** Background restoration must never fire the focus event. */
  showInactive() {
    this.shown = true;
  }
  /** Close in native event order. */
  close() {
    let prevented = false;
    this.emit('close', {
      preventDefault() {
        prevented = true;
      },
    });
    if (prevented) return;
    this.destroyed = true;
    this.emit('closed');
  }
  /** Return the outer screen rectangle. */
  getBounds() {
    return { ...this.getContentBounds(), ...this.position };
  }
  /** Return a deterministic content area. */
  getContentBounds() {
    return { x: this.position.x, y: this.position.y, width: 1280, height: 800 };
  }
  /** Record screen placement. */
  setPosition(x, y) {
    this.position = { x, y };
  }
  /** Only an open fake window is a drop target. */
  isVisible() {
    return !this.destroyed && this.shown;
  }
}
/** The real window graph over hermetic Electron seams and no live profile. */
export function setup(t) {
  const root = mainCtx();
  root.electron.BrowserWindow = Window;
  root.electron.screen = {
    getDisplayNearestPoint: () => ({ workArea: { x: -1600, y: 0, width: 3200, height: 1200 } }),
  };
  root.windows = new BrowserWindows(root);
  const primary = root.windows.current;
  primary.shell.create();
  primary.shell.browsingMode = true;
  t.after(() => {
    root.callGuard.commit();
    root.windows.each((scope) => scope.shell.window.close());
  });
  return { root, primary };
}
