/**
 * Unit tests for the page script (stealth.js): which WebAuthn requests the passkey body
 * answers as a dismissed dialog, the userAgentData body, that the mask installs once per
 * realm, and the child-frame hooks stock Electron needs.
 */
import { describe, it, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  buildMaskPreamble,
  buildPasskeyBody,
  buildUserAgentDataBody,
  buildChildFramesBody,
  buildStealthBody,
  buildPermissionsBody,
} = require('../../../anonymity/stealth.js');

/** Longer than the slowest simulated dismissal. */
const DISMISS_WAIT_MS = 3000;

/** A page whose `navigator.credentials` records every request that reaches the browser. */
function page(options) {
  const reached = [];
  /** Stands in for the browser's own container; the page script patches its prototype. */
  class CredentialsContainer {
    /** A sign-in request that reached the browser. */
    get(o) {
      reached.push(['get', o]);
      return Promise.resolve('native');
    }
    /** A create request that reached the browser. */
    create(o) {
      reached.push(['create', o]);
      return Promise.resolve('native');
    }
  }
  const window = { CredentialsContainer, DOMException, setTimeout: (...a) => setTimeout(...a) };
  window.window = window;
  vm.createContext(window);
  const body = `(function(){'use strict';${buildMaskPreamble()}${buildPasskeyBody(options)}})();`;
  vm.runInContext(body, window);
  return { credentials: new CredentialsContainer(), reached };
}

/** Whether the request settled natively (true) or as a dismissed dialog (false). */
async function reachesBrowser(credentials, method, publicKey) {
  const result = credentials[method]({ publicKey });
  mock.timers.tick(DISMISS_WAIT_MS);
  try {
    return (await result) === 'native';
  } catch (err) {
    assert.equal(err.name, 'NotAllowedError');
    return false;
  }
}

const SECURITY_KEY = { authenticatorSelection: { authenticatorAttachment: 'cross-platform' } };
const THIS_MAC = { authenticatorSelection: { authenticatorAttachment: 'platform' } };

describe('passkey body', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
  afterEach(() => mock.timers.reset());

  it('dismisses every modal request when the runtime has no passkey dialog at all', async () => {
    const { credentials } = page();
    assert.equal(await reachesBrowser(credentials, 'create', THIS_MAC), false);
    assert.equal(await reachesBrowser(credentials, 'get', {}), false);
  });

  it('roaming only: dismisses creating a security-key or phone credential', async () => {
    const { credentials, reached } = page({ roamingOnly: true });
    assert.equal(await reachesBrowser(credentials, 'create', SECURITY_KEY), false);
    assert.deepEqual(reached, []);
  });

  it('roaming only: creating a passkey on this Mac, or with no attachment asked, reaches the browser', async () => {
    const { credentials } = page({ roamingOnly: true });
    assert.equal(await reachesBrowser(credentials, 'create', THIS_MAC), true);
    assert.equal(await reachesBrowser(credentials, 'create', {}), true);
  });

  it('roaming only: dismisses a sign-in only a security key or phone can answer', async () => {
    const { credentials } = page({ roamingOnly: true });
    const allowCredentials = [{ transports: ['usb', 'nfc'] }, { transports: ['hybrid'] }];
    assert.equal(await reachesBrowser(credentials, 'get', { allowCredentials }), false);
  });

  it('roaming only: a sign-in this Mac might answer reaches the browser', async () => {
    const { credentials } = page({ roamingOnly: true });
    for (const allowCredentials of [
      undefined,
      [],
      [{ transports: ['internal', 'hybrid'] }],
      [{ id: 'unknown' }],
      [null],
    ])
      assert.equal(
        await reachesBrowser(credentials, 'get', { allowCredentials }),
        true,
        JSON.stringify(allowCredentials),
      );
  });

  it('leaves passkey autofill pending natively', async () => {
    const { credentials, reached } = page({ roamingOnly: true });
    credentials.get({ publicKey: { allowCredentials: [{ transports: ['usb'] }] }, mediation: 'conditional' });
    assert.equal(reached.length, 1);
  });
});

/** Chrome 152's metadata on a Mac, as the native policy builds it. */
const CHROME_META = {
  brands: [
    { brand: 'Not?A_Brand', version: '24' },
    { brand: 'Chromium', version: '152' },
    { brand: 'Google Chrome', version: '152' },
  ],
  fullVersionList: [
    { brand: 'Not?A_Brand', version: '24.0.0.0' },
    { brand: 'Chromium', version: '152.0.7000.1' },
    { brand: 'Google Chrome', version: '152.0.7000.1' },
  ],
  fullVersion: '152.0.7000.1',
  platform: 'macOS',
  platformVersion: '15.0.0',
  architecture: 'arm',
  model: '',
  mobile: false,
  bitness: '64',
  wow64: false,
  formFactors: ['Desktop'],
};

/** A page whose navigator.userAgentData says what stock Electron says: Chromium only. */
function uaPage() {
  /** Stands in for the browser's own NavigatorUAData; the page script patches its prototype. */
  class NavigatorUAData {
    /** Electron's low-entropy brands. */
    get brands() {
      return [{ brand: 'Chromium', version: '152' }];
    }
    /** Electron's detailed values, for the hints asked. */
    getHighEntropyValues(hints) {
      const values = { brands: this.brands, mobile: false, platform: 'macOS' };
      for (const hint of hints) values[hint] = hint === 'fullVersionList' ? this.brands : 'electron';
      return Promise.resolve(values);
    }
    /** Electron's serialised form. */
    toJSON() {
      return { brands: this.brands, mobile: false, platform: 'macOS' };
    }
  }
  const window = { NavigatorUAData };
  window.window = window;
  vm.createContext(window);
  vm.runInContext(`(function(){'use strict';${buildMaskPreamble()}${buildUserAgentDataBody(CHROME_META)}})();`, window);
  return { data: new NavigatorUAData(), NavigatorUAData, window };
}

/** Brand names, in order. */
const names = (list) => Array.from(list, (b) => b.brand);

describe('userAgentData body', () => {
  it("says Chrome's brands, Google Chrome included, in its order", () => {
    assert.deepEqual(names(uaPage().data.brands), ['Not?A_Brand', 'Chromium', 'Google Chrome']);
  });

  it('answers detailed hints with the metadata, keeping only the keys the page asked for', async () => {
    const values = await uaPage().data.getHighEntropyValues(['fullVersionList', 'architecture', 'uaFullVersion']);
    assert.deepEqual(names(values.fullVersionList), ['Not?A_Brand', 'Chromium', 'Google Chrome']);
    assert.equal(values.architecture, 'arm');
    assert.equal(values.uaFullVersion, '152.0.7000.1');
    assert.equal('bitness' in values, false);
  });

  it('serialises the same brands it reports', () => {
    assert.deepEqual(names(uaPage().data.toJSON().brands), ['Not?A_Brand', 'Chromium', 'Google Chrome']);
  });

  it('throws Illegal invocation when the getter is read off an instance, as the native one does', () => {
    const { NavigatorUAData } = uaPage();
    const get = Object.getOwnPropertyDescriptor(NavigatorUAData.prototype, 'brands').get;
    assert.throws(() => get.call({}), /Illegal invocation/);
  });

  it("reads as native code to the page's own toString", () => {
    const { window } = uaPage();
    const read = (expr) => vm.runInContext(`Function.prototype.toString.call(${expr})`, window);
    assert.match(read('NavigatorUAData.prototype.getHighEntropyValues'), /\[native code\]/);
    assert.match(read("Object.getOwnPropertyDescriptor(NavigatorUAData.prototype, 'brands').get"), /\[native code\]/);
  });
});

describe('mask preamble', () => {
  it('hides the wrapper frame from a native-shaped function that throws', () => {
    const window: Record<string, unknown> = { Error };
    window.window = window;
    vm.createContext(window);
    vm.runInContext(
      `(function(){${buildMaskPreamble()}\n globalThis.wrap = _nativeLike('foo', function () { throw new Error('bad'); }, 0);})();`,
      window,
    );
    const stack = vm.runInContext('try { wrap.call({}); } catch (e) { e.stack; }', window);
    assert.doesNotMatch(String(stack), /at foo /, 'the native-like wrapper no longer appears in the stack');
  });

  it('installs once per realm: the same source run again leaves the first mask in place', () => {
    const window = {};
    window.window = window;
    vm.createContext(window);
    const source = `(function(){'use strict';${buildMaskPreamble()}})();`;
    vm.runInContext(source, window);
    const first = vm.runInContext('Function.prototype.toString', window);
    vm.runInContext(source, window);
    assert.equal(vm.runInContext('Function.prototype.toString', window), first);
    assert.match(
      vm.runInContext('Function.prototype.toString.call(Function.prototype.toString)', window),
      /\[native code\]/,
    );
  });
});

/** One source for every realm, as one tab's frames all get the same one: the mask key is shared. */
const FRAMES_SOURCE = `(function(){'use strict';${buildMaskPreamble()}${buildChildFramesBody('_runner')}})`;

/** A realm with frame-owning elements whose frame count the test controls, and the runner's call count. */
function framesPage(withRunner = true, parent: object | null = null, state = { frames: 0, runs: 0, child: {} }) {
  const window: Record<string, unknown> = { state, ...(parent ? { parent } : {}) };
  vm.createContext(window);
  vm.runInContext(
    `class Node { appendChild(n) { state.frames += n.frames || 0; return n; } }
     class HTMLIFrameElement { get contentWindow() { return state.child; } }
     class ShadowRoot extends Node {}
     Object.defineProperty(globalThis, 'length', { get() { return state.frames; }, configurable: true });
     globalThis.window = globalThis; globalThis.Node = Node; globalThis.HTMLIFrameElement = HTMLIFrameElement; globalThis.ShadowRoot = ShadowRoot;`,
    window,
  );
  const runner = withRunner ? () => state.runs++ : undefined;
  const body = FRAMES_SOURCE;
  vm.runInContext(`(function(_runner){ ${body}(); })`, window)(runner);
  return { window, state, run: (code) => vm.runInContext(code, window) };
}

describe('child frames body', () => {
  it('runs the frame runner when an insertion adds a frame', () => {
    const { state, run } = framesPage();
    run('new Node().appendChild({ frames: 1 })');
    assert.equal(state.runs, 1);
  });

  it('skips the runner when an insertion adds no frame', () => {
    const { state, run } = framesPage();
    run('new Node().appendChild({ frames: 1 }); new Node().appendChild({})');
    assert.equal(state.runs, 1);
  });

  it('runs the runner before an unpatched child window is handed to the page, and hands back the native value', () => {
    const { state, run } = framesPage();
    assert.equal(run('new HTMLIFrameElement().contentWindow'), state.child);
    assert.equal(state.runs, 1);
  });

  it('checks a child window once: later reads of the same window do not run the runner', () => {
    const { state, run } = framesPage();
    run('const f = new HTMLIFrameElement(); f.contentWindow; f.contentWindow;');
    assert.equal(state.runs, 1);
  });

  it('runs the runner on an insertion into a shadow root, whose frames window.length does not count', () => {
    const { state, run } = framesPage();
    run('new ShadowRoot().appendChild({}); new ShadowRoot().appendChild({})');
    assert.equal(state.runs, 2);
  });

  it('reads as native code to the page', () => {
    const { run } = framesPage();
    const read = (expr) => run(`Function.prototype.toString.call(${expr})`);
    assert.equal(read('Node.prototype.appendChild'), 'function appendChild() { [native code] }');
    assert.equal(
      read("Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow').get"),
      'function get contentWindow() { [native code] }',
    );
  });

  it('lends its runner to a child realm that has none, so frames nested inside it are patched too', () => {
    const top = framesPage();
    // A vm context's own object does not carry its builtins; a window does.
    top.window.Function = top.run('Function');
    const child = framesPage(false, top.window, top.state);
    child.run('new Node().appendChild({ frames: 1 })');
    assert.equal(top.state.runs, 1);
  });

  it('changes nothing in a realm with no runner and no parent to borrow one from', () => {
    const { run } = framesPage(false);
    assert.doesNotMatch(run('Function.prototype.toString.call(Node.prototype.appendChild)'), /native code/);
  });
});

/** A bare page realm (no window.chrome, as Electron has none) after the stealth body ran; `nav` is its navigation entry. */
function chromePage(nav: object = {}) {
  const navigator = { webdriver: false, plugins: { length: 1 } };
  const performance = { timeOrigin: 1e12, now: () => 1, getEntriesByType: () => [nav] };
  const window: Record<string, unknown> = { navigator, performance, outerWidth: 1, outerHeight: 1 };
  window.window = window;
  window.Navigator = class Navigator {};
  vm.createContext(window);
  vm.runInContext(`(function(){'use strict';${buildMaskPreamble()}${buildStealthBody()}})();`, window);
  return (code: string) => vm.runInContext(code, window);
}

describe('window.chrome stand-in', () => {
  it('makes loadTimes and csi constructible with an own prototype, as Chrome 158 has them', () => {
    const run = chromePage();
    for (const name of ['loadTimes', 'csi']) {
      assert.equal(run(`Reflect.ownKeys(chrome.${name}).join()`), 'length,name,prototype');
      assert.doesNotThrow(() => run(`new chrome.${name}()`));
      assert.equal(run(`Function.prototype.toString.call(chrome.${name})`), 'function () { [native code] }');
      assert.equal(run(`chrome.${name}.name`), '');
    }
  });

  it('reports a load milestone not reached yet as 0 and no negotiated protocol as unknown', () => {
    const times = chromePage({ startTime: 0, responseStart: 5, nextHopProtocol: '' })('chrome.loadTimes()');
    assert.equal(times.finishLoadTime, 0);
    assert.equal(times.finishDocumentLoadTime, 0);
    assert.deepEqual(
      [times.wasFetchedViaSpdy, times.npnNegotiatedProtocol, times.connectionInfo],
      [false, '', 'unknown'],
    );
  });

  it('reports the negotiated protocol of an h2 page', () => {
    const times = chromePage({ nextHopProtocol: 'h2', loadEventEnd: 9 })('chrome.loadTimes()');
    assert.deepEqual([times.wasFetchedViaSpdy, times.connectionInfo], [true, 'h2']);
    assert.ok(times.finishLoadTime > 0);
  });
});

/** Whether the permissions body gives a realm with this platform a navigator.share. */
function sharesOn(platform: string): boolean {
  /** Stands in for the browser's Navigator, which Electron ships without share. */
  class Navigator {}
  const window: Record<string, unknown> = { Navigator, navigator: { platform }, DOMException };
  window.window = window;
  vm.createContext(window);
  vm.runInContext(`(function(){'use strict';${buildMaskPreamble()}${buildPermissionsBody()}})();`, window);
  return 'share' in Navigator.prototype;
}

describe('navigator.share', () => {
  it('is added for a Mac persona, where Chrome has it', () => assert.equal(sharesOn('MacIntel'), true));
  it('is left out for a Linux persona, where Chrome has none', () => assert.equal(sharesOn('Linux x86_64'), false));
});
