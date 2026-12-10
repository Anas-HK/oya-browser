/**
 * Unit tests for address-bar navigation: the scheme default, cookie pull and
 * protection before the load, and the load skipped when superseded.
 */
import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { TabManager } from '../../../../src/main/tabs/tabs.ts';
import { normalizeAddress } from '../../../../src/main/tabs/navigation.ts';
import { HOME_URL } from '../../../../src/main/tabs/constants.ts';
import { mainCtx } from '../../support/main-ctx.cjs';
import { flush } from '../../support/fakes.cjs';
import { incognitoSession } from '../../support/incognito.ts';

describe('address-bar navigation', () => {
  let ctx, tab;
  beforeEach(async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    ctx = mainCtx({ tabs: TabManager });
    tab = ctx.tabs.find(ctx.tabs.createTab(''));
    await tab.ready;
  });
  afterEach(() => mock.timers.reset());

  it('adds https to an address typed without a scheme, and trims it', () => {
    assert.equal(normalizeAddress('  example.com '), 'https://example.com');
    assert.equal(normalizeAddress('a.test/x?y=1'), 'https://a.test/x?y=1');
    assert.equal(normalizeAddress('HTTP://a.test'), 'HTTP://a.test');
  });

  it('uses plain http for this machine and bare IPs', () => {
    assert.equal(normalizeAddress('localhost:3000/app'), 'http://localhost:3000/app');
    assert.equal(normalizeAddress('127.0.0.1:8080'), 'http://127.0.0.1:8080');
    assert.equal(normalizeAddress('192.168.1.20'), 'http://192.168.1.20');
  });

  it('opens about:blank as it is', () => {
    assert.equal(normalizeAddress('about:blank'), 'about:blank');
  });

  it('searches for anything that is not an address, other schemes included', () => {
    assert.equal(normalizeAddress('best running shoes'), 'https://www.google.com/search?q=best%20running%20shoes');
    assert.equal(normalizeAddress('oya'), 'https://www.google.com/search?q=oya');
    assert.equal(
      normalizeAddress('file:///etc/passwd'),
      'https://www.google.com/search?q=file%3A%2F%2F%2Fetc%2Fpasswd',
    );
    assert.equal(normalizeAddress('javascript:alert(1)'), 'https://www.google.com/search?q=javascript%3Aalert(1)');
  });

  it('pulls the host cookies, records the move, then loads', async () => {
    const pulled = [];
    ctx.cookies.pullCookiesFor = async (url) => pulled.push(url);
    const recorded = mock.method(ctx.recorder, 'recordNavigation', () => {});
    await ctx.tabs.navigateActive('a.test/x');
    // The load itself waits one tick on the tab's protection, which has settled.
    await flush();
    assert.deepEqual(pulled, ['https://a.test/x']);
    assert.deepEqual(recorded.mock.calls[0].arguments, ['https://a.test/x']);
    assert.equal(tab.view.webContents.loaded.at(-1), 'https://a.test/x');
    assert.equal(tab.navigationPending, false);
  });

  it('drops a navigation another one replaced while it waited', async () => {
    let release;
    ctx.cookies.pullCookiesFor = () => new Promise((resolve) => (release = resolve));
    const first = ctx.tabs.navigateActive('first.test');
    tab.navigationRequest++;
    release();
    await first;
    assert.ok(!tab.view.webContents.loaded.includes('https://first.test'));
  });

  it('does not load when control passed to an agent meanwhile', async () => {
    ctx.control.state.interactive = false;
    await ctx.tabs.navigateActive('a.test');
    assert.ok(!tab.view.webContents.loaded.includes('https://a.test'));
    assert.equal(tab.navigationPending, false);
  });

  it('an address-bar load hands the page the keyboard, so Cmd/Ctrl+A selects the page', async () => {
    tab.view.webContents.calls.length = 0;
    await ctx.tabs.navigateActive('a.test');
    assert.ok(tab.view.webContents.calls.includes('focus'));
  });

  it('an address typed on the start page focuses the page once it starts loading and leaves the start page', async () => {
    const home = ctx.tabs.find(ctx.tabs.createTab(HOME_URL, true));
    await home.ready;
    await ctx.tabs.navigateActive('a.test');
    assert.ok(!home.view.webContents.calls.includes('focus'), 'not while it is still the start page');
    home.view.webContents.emit('did-start-navigation', { isMainFrame: true, url: 'https://a.test/' });
    assert.ok(home.view.webContents.calls.includes('focus'));
  });

  it('a start-page load refused for want of protection leaves no focus listener behind', async () => {
    const home = ctx.tabs.find(ctx.tabs.createTab(HOME_URL, true));
    await home.ready;
    home.protection = 'failed';
    const before = home.view.webContents.listenerCount('did-start-navigation');
    await ctx.tabs.navigateActive('a.test');
    await ctx.tabs.navigateActive('b.test');
    await flush();
    assert.equal(home.view.webContents.listenerCount('did-start-navigation'), before);
  });

  it('a load that finishes after the person moved to another tab does not focus the hidden page', async () => {
    let release;
    ctx.cookies.pullCookiesFor = () => new Promise((resolve) => (release = resolve));
    const pending = ctx.tabs.navigateActive('a.test');
    ctx.tabs.createTab('https://other.test/', true);
    tab.view.webContents.calls.length = 0;
    release();
    await pending;
    assert.ok(!tab.view.webContents.calls.includes('focus'));
  });

  it('a load refused because an agent took control does not focus the page', async () => {
    tab.view.webContents.calls.length = 0;
    ctx.control.state.interactive = false;
    await ctx.tabs.navigateActive('a.test');
    assert.ok(!tab.view.webContents.calls.includes('focus'));
  });

  it('does nothing without an active tab', async () => {
    ctx.tabs.closeTab(tab.id, { keepOne: false });
    await ctx.tabs.navigateActive('a.test');
  });
});

describe('address-bar navigation in incognito', () => {
  afterEach(() => mock.timers.reset());

  it('typing an address in incognito pulls no cookies and records nothing, then loads', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const ctx = mainCtx();
    ctx.tabs = new TabManager(ctx, await incognitoSession());
    const tab = ctx.tabs.find(ctx.tabs.createTab(''));
    await tab.ready;
    const pulled = mock.method(ctx.cookies, 'pullCookiesFor', async () => {});
    const recorded = mock.method(ctx.recorder, 'recordNavigation', () => {});
    await ctx.tabs.navigateActive('private.test');
    await flush();
    assert.equal(pulled.mock.callCount(), 0);
    assert.equal(recorded.mock.callCount(), 0);
    assert.equal(tab.view.webContents.loaded.at(-1), 'https://private.test');
  });
});
