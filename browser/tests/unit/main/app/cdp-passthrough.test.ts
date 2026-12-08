/** The passthrough keeps the front door's rules: persona, files, web-only egress, and id translation per tab. */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { CdpPassthrough, passesThrough } from '../../../../src/main/app/cdp-passthrough.ts';

/** A tab whose debugger answers with the CDP id 'CDP' and echoes params back. */
function fixture(allowed = true) {
  const calls: unknown[][] = [];
  const dbg = Object.assign(new EventEmitter(), {
    attached: false,
    isAttached() {
      return this.attached;
    },
    attach() {
      this.attached = true;
    },
    detach() {
      this.attached = false;
    },
    async sendCommand(method: string, params?: object, child?: string) {
      calls.push([method, params, child]);
      return method === 'Target.getTargetInfo' ? { targetInfo: { targetId: 'CDP' } } : { echo: params };
    },
  });
  const webContents = { isDestroyed: () => false, debugger: dbg } as any;
  const deps = { view: () => ({ webContents }), allowedURL: () => allowed };
  const through = new CdpPassthrough(deps);
  return { through, dbg, calls, another: () => new CdpPassthrough(deps) };
}
afterEach(() => {
  delete process.env.OYA_CDP_PASSTHROUGH;
  delete process.env.OYA_CDP_NATIVE_RUNTIME;
});
test('page domains pass through; browser-wide ones and other tabs do not', () => {
  assert.equal(passesThrough('Runtime.callFunctionOn'), true);
  assert.equal(passesThrough('Target.setAutoAttach'), true);
  for (const method of ['Browser.close', 'Target.createTarget', 'Storage.getCookies', 'Debugger.enable', 'IO.read'])
    assert.equal(passesThrough(method), false, method);
});
test('OYA_CDP_PASSTHROUGH=0 turns the passthrough off', () => {
  process.env.OYA_CDP_PASSTHROUGH = '0';
  assert.equal(passesThrough('Page.enable'), false);
});
test('the persona owns identity: overrides are refused before reaching the tab', async () => {
  const f = fixture();
  await assert.rejects(f.through.send('t', 'Emulation.setUserAgentOverride', { userAgent: 'x' }), /persona/);
  await assert.rejects(f.through.send('t', 'Emulation.setTimezoneOverride', { timezoneId: 'UTC' }), /persona/);
  assert.equal(f.calls.length, 0);
});
test('loads that skip navigation are refused', async () => {
  const f = fixture();
  await assert.rejects(f.through.send('t', 'Network.loadNetworkResource', { url: 'https://x.test' }), /egress/);
  assert.equal(f.calls.length, 0);
});
test('navigation opens only web addresses the egress rules allow', async () => {
  await assert.rejects(fixture().through.send('t', 'Page.navigate', { url: 'file:///etc/passwd' }), /http/);
  await assert.rejects(fixture(false).through.send('t', 'Page.navigate', { url: 'https://x.test' }), /egress/);
  await assert.rejects(
    fixture(false).through.send('t', 'Fetch.continueRequest', { requestId: '1', url: 'https://x.test' }),
    /egress/,
  );
  await fixture().through.send('t', 'Page.navigate', { url: 'https://x.test' });
});
test("the tab's main frame id is the front door's target id, both ways", async () => {
  const f = fixture();
  const reply = await f.through.send('t', 'Page.navigate', { url: 'https://x.test', frameId: 't' });
  assert.deepEqual(f.calls.at(-1), ['Page.navigate', { url: 'https://x.test', frameId: 'CDP' }, undefined]);
  assert.deepEqual(reply, { echo: { url: 'https://x.test', frameId: 't' } });
});
test('events carry the translated id until the watch stops', async () => {
  const f = fixture();
  await f.through.send('t', 'Page.enable', {});
  const seen: unknown[] = [];
  const stop = f.through.watch('t', (method, params, child) => seen.push([method, params, child]));
  f.dbg.emit('message', {}, 'Page.frameNavigated', { frame: { id: 'CDP' } }, 'child');
  stop();
  f.dbg.emit('message', {}, 'Page.frameNavigated', { frame: { id: 'CDP' } });
  assert.deepEqual(seen, [['Page.frameNavigated', { frame: { id: 't' } }, 'child']]);
});

test('the last connection to leave a tab detaches its debugger', async () => {
  const f = fixture();
  const second = f.another();
  await f.through.send('t', 'Page.enable', {});
  await second.send('t', 'Page.enable', {});
  f.through.dispose();
  assert.equal(f.dbg.attached, true, 'another connection still holds it');
  second.dispose();
  assert.equal(f.dbg.attached, false);
});
test('a connection that never used a tab leaves its debugger alone', () => {
  const f = fixture();
  f.dbg.attached = true;
  f.through.dispose();
  assert.equal(f.dbg.attached, true);
});

test('by default Runtime, isolated worlds and handle-based DOM methods still pass through', () => {
  for (const method of ['Runtime.enable', 'Runtime.evaluate', 'Page.createIsolatedWorld'])
    assert.equal(passesThrough(method), true, method);
  assert.equal(passesThrough('DOM.getContentQuads', { objectId: 'h1' }), true);
});
test('the native Runtime mode keeps Runtime, isolated worlds and handle-based DOM methods from the debugger', () => {
  process.env.OYA_CDP_NATIVE_RUNTIME = '1';
  for (const method of ['Runtime.enable', 'Runtime.evaluate', 'Runtime.callFunctionOn', 'Page.createIsolatedWorld'])
    assert.equal(passesThrough(method), false, method);
  assert.equal(passesThrough('DOM.getContentQuads', { objectId: 'h1' }), false);
  assert.equal(passesThrough('DOM.getDocument', {}), true);
  assert.equal(passesThrough('Page.navigate', {}), true);
});
test('by default auto-attach reaches the tab exactly as the client sent it', async () => {
  const f = fixture();
  const params = { autoAttach: true, flatten: true, waitForDebuggerOnStart: true };
  await f.through.send('t', 'Target.setAutoAttach', params);
  assert.deepEqual(f.calls.at(-1), ['Target.setAutoAttach', params, undefined]);
});
test('in the native Runtime mode auto-attach neither pauses nor attaches workers', async () => {
  process.env.OYA_CDP_NATIVE_RUNTIME = '1';
  const f = fixture();
  await f.through.send('t', 'Target.setAutoAttach', { autoAttach: true, flatten: true, waitForDebuggerOnStart: true });
  const sent = f.calls.at(-1)![1] as any;
  assert.equal(sent.waitForDebuggerOnStart, false);
  assert.deepEqual(
    sent.filter.filter((entry: any) => entry.exclude).map((entry: any) => entry.type),
    ['worker', 'service_worker', 'shared_worker'],
  );
  await f.through.send('t', 'Target.setAutoAttach', { autoAttach: false, flatten: true });
  assert.deepEqual(f.calls.at(-1)![1], { autoAttach: false, flatten: true }, 'disabling carries no filter');
});
