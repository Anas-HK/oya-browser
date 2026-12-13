/** A URL alone never grants control of a shared, replaced or revoked tab. */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { NativePages } from '../../../../src/main/app/native-pages.ts';

it('lends only an active private cloud tab that the same connection created', async () => {
  const url = 'https://test.invalid/';
  const hash = createHash('sha256').update(url).digest('hex');
  const session = {};
  const tab = { id: 1, view: { webContents: { session, getURL: () => url } } };
  let current = tab,
    live = true;
  const deps = {
    config: { values: { provider: 'oya-cloud' } },
    actions: { waitForTabReady: async () => {} },
    tabs: { activeTabId: 1, createTab: () => 1, find: () => current },
    windows: { allTabs: () => [tab] },
  };
  const contexts = { get: () => session, id: (s: object) => (live && s === session ? 'owned' : undefined) };
  const owner = { deps, contexts, check: () => {}, ready: () => 'target', observable: () => true };
  const pages = new NativePages(owner as any);
  const owns = () => pages.ownsReplayTab(1, hash);
  assert.equal(owns(), false);
  await pages.open(url, 'owned');
  assert.equal(owns(), true);
  assert.equal(new NativePages(owner as any).ownsReplayTab(1, hash), false);
  assert.equal(pages.ownsReplayTab(1, 'stale'), false);
  current = { ...tab };
  assert.equal(owns(), false);
  current = tab;
  deps.tabs.activeTabId = 2;
  assert.equal(owns(), false);
  deps.tabs.activeTabId = 1;
  deps.config.values.provider = 'desktop';
  assert.equal(owns(), false);
  deps.config.values.provider = 'oya-cloud';
  live = false;
  assert.equal(owns(), false);
});
