/** Native session protection precedes all surfaces and never attaches debugging instrumentation. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownSession } from '../../../../src/main/native-contexts/index.ts';
import { Protection, exitProxy } from '../../../../src/main/tabs/protection.ts';
import { mainCtx, FakeBrowserView } from '../../support/main-ctx.cjs';
import { nativeProtectionFixture } from '../../support/native-protection.ts';
import { STOCK_PERSONA } from '../../../../src/shared/stock-persona.ts';
import { readFileSync } from 'node:fs';
/** Compose a native engine session with ordinary application services. */
function fixture(fail = '') {
  const engine = nativeProtectionFixture(fail);
  const ctx = mainCtx({ protection: Protection });
  ctx.world = { ensure: async () => 1 };
  const view = new FakeBrowserView();
  view.webContents.session = engine.session;
  return { ...engine, ctx, view };
}
test('refuses an unconfigured session instead of declaring a tab protected', async () => {
  const { ctx, view } = fixture();
  assert.equal(await ctx.protection.setupTabCDP(view), false);
  assert.deepEqual(view.webContents.debugger.methods(), []);
});
test('native configuration protects tabs once without touching any debugger', async () => {
  const { ctx, view, session, calls } = fixture();
  ctx.protection.configureSession(session);
  ctx.protection.configureSession(session);
  assert.equal(await ctx.protection.setupTabCDP(view), true);
  assert.equal(calls.filter((name) => name === 'scripts').length, 1);
  assert.deepEqual(view.webContents.debugger.methods(), []);
  ctx.protection.resetTabCDP(view);
  assert.equal(await ctx.protection.setupTabCDP(view), true);
});
test('a stock engine gets the user agent and the tab-preload source, never a native setter', async () => {
  const { ctx, session, calls, view } = fixture();
  delete session._setOyaPreScriptPolicy;
  const agents: string[][] = [];
  session.setUserAgent = (agent: string, languages: string) => agents.push([agent, languages]);
  session.registerPreloadScript = () => 'id-1';
  session.unregisterPreloadScript = () => {};
  session.webRequest = { onBeforeSendHeaders: () => {}, onHeadersReceived: () => {} };
  ctx.protection.configureSession(session);
  assert.deepEqual(calls, []);
  assert.equal(agents.length, 1);
  assert.equal(ctx.electron.app.userAgentFallback, agents[0][0], 'cross-origin iframes get the same agent');
  assert.match(ctx.protection.stockSource(session), /\S/);
  assert.equal(await ctx.protection.setupTabCDP(view), true);
  assert.deepEqual(view.webContents.debugger.methods(), []);
});
/** The preload registration a fake session is asked to make. */
interface PreloadRegistration {
  /** Its type ('service-worker') and the preload file on disk. */
  type: string;
  /** Absolute path of the preload file. */
  filePath: string;
}

/** A fake registerPreloadScript that records its calls and returns an id. */
function fakeRegister(sink: PreloadRegistration[]): (reg: PreloadRegistration) => string {
  return (reg) => {
    sink.push(reg);
    return `id-${sink.length}`;
  };
}

/** A stock session that keeps its user agent and the header hook it is given. */
function stockSession(session: any) {
  delete session._setOyaPreScriptPolicy;
  const hooks: Record<string, any> = {};
  session.setUserAgent = (agent: string) => (hooks.agent = agent);
  hooks.preloads = [];
  session.registerPreloadScript = fakeRegister(hooks.preloads);
  session.unregisterPreloadScript = () => {};
  session.webRequest = {
    onBeforeSendHeaders: (fn: unknown) => (hooks.send = fn),
    onHeadersReceived: (fn: unknown) => (hooks.receive = fn),
  };
  return hooks;
}

/** The headers the hook sends for a top-level https page. */
function sentHeaders(hooks: Record<string, any>): Record<string, string> {
  let headers: Record<string, string> = {};
  const request = { url: 'https://webex.test/', resourceType: 'mainFrame', requestHeaders: {} };
  hooks.send(request, (answer: any) => (headers = answer.requestHeaders));
  return headers;
}

test("a stock engine sends Chrome's client hints, naming Google Chrome at the user agent's major", () => {
  const { ctx, session } = fixture();
  const hooks = stockSession(session);
  ctx.protection.configureSession(session);
  const headers = sentHeaders(hooks);
  const major = hooks.agent.match(/Chrome\/(\d+)/)[1];
  assert.match(headers['sec-ch-ua'], new RegExp(`"Google Chrome";v="${major}"`));
  assert.equal(headers['sec-ch-ua-mobile'], '?0');
  assert.match(headers['sec-ch-ua-platform'], /^"\w+"$/);
});

test("a stock engine's page source says the same brands as its headers", () => {
  const { ctx, session } = fixture();
  const hooks = stockSession(session);
  ctx.protection.configureSession(session);
  const brands = sentHeaders(hooks)['sec-ch-ua'].match(/"([^"]+)";v="(\d+)"/g)!;
  const source = ctx.protection.stockSource(session);
  assert.match(source, /NavigatorUAData/);
  for (const pair of brands) {
    const [, brand, version] = pair.match(/"([^"]+)";v="(\d+)"/)!;
    assert.ok(source.includes(JSON.stringify({ brand, version })), `${brand} ${version} in the page source`);
  }
});

test("a stock engine's page source patches child frames through the preload's runner", () => {
  const { ctx, session } = fixture();
  stockSession(session);
  ctx.protection.configureSession(session);
  assert.match(ctx.protection.stockSource(session), new RegExp(`typeof ${STOCK_PERSONA.FRAME_RUNNER} === 'function'`));
});

test("a stock engine registers a service-worker preload whose source carries Chrome's brands", () => {
  const { ctx, session } = fixture();
  const hooks = stockSession(session);
  ctx.protection.configureSession(session);
  assert.equal(hooks.preloads.length, 1);
  assert.equal(hooks.preloads[0].type, 'service-worker');
  const written = readFileSync(hooks.preloads[0].filePath, 'utf8');
  assert.match(written, /contextBridge/);
  assert.match(written, /Google Chrome/);
});

test('a native engine leaves nothing for the tab preload to run', () => {
  const { ctx, session } = fixture();
  ctx.protection.configureSession(session);
  assert.equal(ctx.protection.stockSource(session), '');
});
test('failed source installation permanently quarantines the exact session', async () => {
  const { ctx, session, view } = fixture('scripts');
  assert.throws(() => ctx.protection.configureSession(session), /engine failure/);
  assert.throws(() => ctx.protection.configureSession(session), /restart Oya/);
  assert.equal(await ctx.protection.setupTabCDP(view), false);
});
test('a popup with an unowned partition is closed', () => {
  const { ctx, view } = fixture();
  let closed = false;
  ctx.protection.protectPopup({
    webContents: view.webContents,
    destroy() {
      closed = true;
    },
  });
  assert.equal(closed, true);
});
test('a sign-in popup offers the person control, since only they can answer a passkey or a code', () => {
  const { ctx, view, session } = fixture();
  ctx.protection.configureSession(session);
  ctx.protection.protectPopup({ webContents: view.webContents, destroy: () => assert.fail('closed') });
  assert.deepEqual(ctx.shield.takeover.asked, ['This sign-in needs you']);
});
test('analyzer is deferred until requested and runs through the isolated world', async () => {
  const { ctx, view } = fixture();
  let calls = 0;
  ctx.world.ensure = async () => calls++;
  await ctx.protection.injectScripts(view, true);
  assert.equal(calls, 0);
  await ctx.protection.injectScripts(view);
  assert.equal(calls, 1);
});
test('governed egress overrides the persona proxy', () => {
  assert.equal(
    exitProxy({ proxy: { host: 'persona.test', port: 8080 } }, { host: 'managed.test', port: 8080 }).host,
    'managed.test',
  );
});

test('regional settings belong to the installed session and are unavailable before protection', () => {
  const { ctx, session } = fixture();
  assert.throws(() => ctx.protection.sessionRegion(session));
  ctx.protection.configureSession(session);
  const { locale, timeZone } = Intl.DateTimeFormat().resolvedOptions();
  const installed = ctx.protection.sessionRegion(session);
  assert.deepEqual(installed, { locale, timeZone });
  assert.ok(Object.isFrozen(installed));
  assert.throws(() => ctx.protection.sessionRegion(fixture().session));
});

/** A cloud persona's current proxy exit can differ from its saved region. */
function withProxy() {
  const f = fixture();
  f.ctx.config.values.provider = 'oya-cloud';
  f.ctx.persona.exitZone = 'America/Chicago';
  f.ctx.persona.active = {
    navigator: { platform: 'Win32', languages: ['en-US', 'en'], hardwareConcurrency: 8 },
    timezone: 'America/New_York',
    locale: 'en-US',
    proxy: { host: 'proxy.test', port: 8080 },
    screen: { width: 1440, height: 900 },
    canvas: { noiseSeed: 0.2 },
    audio: { noiseSeed: 0.5 },
  };
  return f;
}

test('a cold private timezone request overrides the proxy default without changing the route or persona', () => {
  const { ctx, session, state } = withProxy();
  const original = structuredClone(ctx.persona.active);
  ownSession(session, {}, 'cold');
  ctx.protection.configureSession(session, 'America/Los_Angeles');
  assert.equal(ctx.protection.sessionRegion(session).timeZone, 'America/Los_Angeles');
  assert.equal(state.timeZone, 'America/Los_Angeles');
  assert.deepEqual(ctx.persona.active, original);
  assert.equal(ctx.persona.exitZone, 'America/Chicago');
  assert.throws(() => ctx.protection.configureSession(session, 'Europe/Paris'));
});
test('an omitted private setting retains the current proxy exit zone', () => {
  const { ctx, session } = withProxy();
  ownSession(session, {}, 'cold');
  ctx.protection.configureSession(session);
  assert.equal(ctx.protection.sessionRegion(session).timeZone, 'America/Chicago');
});
test('the same request cannot override the shared profile timezone', () => {
  const { ctx, session } = withProxy();
  ctx.protection.configureSession(session, 'America/Los_Angeles');
  assert.equal(ctx.protection.sessionRegion(session).timeZone, 'America/Chicago');
});
