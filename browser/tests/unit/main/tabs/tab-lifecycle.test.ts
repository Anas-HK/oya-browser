/**
 * Unit tests for src/main/tabs/tab-lifecycle.ts's zoom reports: a shown tab's
 * zoom reaches the toolbar when it mounts and when its page goes to another site,
 * read live, since tabs on one site share one zoom and are not told when it moves;
 * and which page gets the keyboard when a tab is shown.
 */
import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mountTab, updateTabUrl } from '../../../../src/main/tabs/tab-lifecycle.ts';
import { TabManager } from '../../../../src/main/tabs/tabs.ts';
import { HOME_URL } from '../../../../src/main/tabs/constants.ts';
import { mainCtx } from '../../support/main-ctx.cjs';

/** Chromium's zoom per site, shared by every page on it. */
const zoomBySite = new Map<string, number>();

/** A tab whose page's zoom is its site's. */
function tabOn(id: number, url: string): any {
  const webContents = {
    getZoomLevel: () => zoomBySite.get(new URL(webContents.url).origin) ?? 0,
    isDestroyed: () => false,
    url,
  };
  return { id, url, title: '', view: { webContents } };
}

/** A window over `tabs`, showing `active`, with the zoom reports its shell was sent. */
function windowOver(tabs: any[], active: number) {
  const sent = [];
  const deps: any = {
    overlays: { names: new Set(['legacy']) },
    shell: { window: { webContents: { focus() {} } }, send: (ch, data) => ch === 'page-zoom' && sent.push(data) },
    layout: { layoutActiveTab() {} },
    findBar: { follow() {} },
    tabs: { activeTabId: active, find: (id) => tabs.find((t) => t.id === id), sendTabList() {} },
  };
  return { deps, sent };
}

describe('tab zoom reports', () => {
  it('two tabs on one site share one zoom: switching back shows the shared value', () => {
    zoomBySite.clear();
    const [a, b] = [tabOn(1, 'https://same.test/a'), tabOn(2, 'https://same.test/b')];
    const { deps, sent } = windowOver([a, b], 2);
    zoomBySite.set('https://same.test', 1.5); // zoomed from tab 2; tab 1 is told nothing
    deps.tabs.activeTabId = 1;
    mountTab(deps, a);
    assert.deepEqual(sent, [{ percent: 131, announce: false }]);
  });

  it("a site change in the shown tab sends the new site's zoom, unannounced", () => {
    zoomBySite.clear();
    zoomBySite.set('https://zoomed.test', 0.5);
    const tab = tabOn(1, 'https://zoomed.test/');
    const { deps, sent } = windowOver([tab], 1);
    tab.view.webContents.url = 'https://plain.test/';
    updateTabUrl(deps.tabs, deps.shell, tab, 'https://plain.test/');
    assert.deepEqual(sent, [{ percent: 100, announce: false }]);
  });

  it('a navigation in a background tab sends no zoom', () => {
    const tab = tabOn(2, 'https://a.test/');
    const { deps, sent } = windowOver([tab], 1);
    updateTabUrl(deps.tabs, deps.shell, tab, 'https://b.test/');
    assert.deepEqual(sent, []);
  });
});

describe('keyboard focus when a person picks a tab', () => {
  let ctx, first, second;
  beforeEach(async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    ctx = mainCtx({ tabs: TabManager });
    first = ctx.tabs.find(ctx.tabs.createTab('https://one.test/', true));
    second = ctx.tabs.find(ctx.tabs.createTab('https://two.test/', true));
    await Promise.all([first.ready, second.ready]);
    first.view.webContents.calls.length = 0;
  });
  afterEach(() => mock.timers.reset());

  /** Whether `tab`'s page was given the keyboard since the reset. */
  const focused = (tab: any): boolean => tab.view.webContents.calls.includes('focus');

  it('a person switching to a web tab gives its page the keyboard, so Cmd/Ctrl+A selects the page', () => {
    ctx.tabs.selectTab(first.id);
    assert.ok(focused(first));
  });

  it('a tab shown for anyone else (an agent, a restore) does not take the keyboard', () => {
    ctx.tabs.activateTab(first.id);
    assert.ok(!focused(first));
  });

  it('the start page is not focused as a page: the address bar keeps the keyboard', async () => {
    const home = ctx.tabs.find(ctx.tabs.createTab(HOME_URL, true));
    await home.ready;
    ctx.tabs.selectTab(first.id);
    home.view.webContents.calls.length = 0;
    ctx.tabs.selectTab(home.id);
    assert.ok(!focused(home));
  });

  it('a tab shown under an overlay does not take the keyboard', () => {
    ctx.overlays.names.add('settings');
    ctx.tabs.selectTab(first.id);
    assert.ok(!focused(first));
  });

  it("an agent's tab does not take the keyboard", () => {
    ctx.control.state.interactive = false;
    ctx.tabs.selectTab(first.id);
    assert.ok(!focused(first));
  });

  it('a page already closed is not focused', () => {
    first.view.webContents.isDestroyed = () => true;
    ctx.tabs.selectTab(first.id);
    assert.ok(!focused(first));
  });
});
