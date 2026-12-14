/** A click from the agent that holds control reaches its own page under its own control shield. */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import {
  requireDebugMouseAvailable,
  sendDebugMouse,
  useNativeMouse,
} from '../../../../src/main/browser-debug/native-input.ts';
import type { BrowserWindow } from 'electron';
import type { NativePage } from '../../../../src/main/native/index.ts';
import type { DebugObstruction } from '../../../../src/main/browser-debug/surface.ts';

/** The one field of an input event these tests read. */
interface Sent {
  /** Electron's event name. */ type: string;
}
const bounds = { x: 0, y: 0, width: 900, height: 600 };
const window = {
  isDestroyed: () => false,
  isVisible: () => true,
  isMinimized: () => false,
} as unknown as BrowserWindow;

/** A page whose input is recorded, under the given native layer, as if on macOS. */
function setup(obstruction?: DebugObstruction) {
  const events: string[] = [];
  const webContents = {
    /** The page is at 100%. */
    getZoomFactor: () => 1,
    /** Records what reached the page. */
    sendInputEvent(e: Sent) {
      events.push(e.type);
    },
  };
  const page = { webContents } as unknown as NativePage;
  useNativeMouse(() => ({ window, bounds, obstruction }), '/no/addon');
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
  return { page, events };
}

it('sends a click under the control shield to the owned page itself', () => {
  const real = process.platform;
  try {
    const { page, events } = setup('browser_control_shield');
    assert.doesNotThrow(() => requireDebugMouseAvailable(page));
    assert.deepEqual(
      sendDebugMouse(page, { x: 10, y: 20 }, 'mouseClick', () => {}),
      ['mousedown', 'mouseup'],
    );
    assert.deepEqual(events, ['mouseDown', 'mouseUp']);
  } finally {
    Object.defineProperty(process, 'platform', { value: real, configurable: true });
  }
});

it('still refuses a click when any other native layer covers the page', () => {
  const real = process.platform;
  try {
    const { page, events } = setup('native_occlusion');
    assert.throws(() => requireDebugMouseAvailable(page), { code: 'native_input_unavailable' } as object);
    assert.deepEqual(events, []);
  } finally {
    Object.defineProperty(process, 'platform', { value: real, configurable: true });
  }
});
