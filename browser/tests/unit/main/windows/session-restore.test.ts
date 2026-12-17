/** Round-trip desktop updates through real independent tab managers and the update close sequence. */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { SessionTabs } from '../../../../src/main/tabs/session-tabs.ts';
import { HOME_URL, SESSION_SAVE_DELAY_MS } from '../../../../src/main/tabs/constants.ts';
import { setup } from '../../support/browser-windows.ts';
import { memoryFile } from '../../support/main-ctx.cjs';
import { flush } from '../../support/fakes.cjs';

/** Wire the production subscription so close notifications and scheduled saves compete as on desktop. */
function desktop(t, file) {
  const { root, primary } = setup(t);
  root.sessionTabs = new SessionTabs(root, file);
  const unsubscribe = root.windows.tabEvents.subscribe(() => root.sessionTabs.changed());
  t.after(unsubscribe);
  primary.tabs.createTab(HOME_URL);
  return { root, primary };
}

/** Read the actual local strips, including duplicate addresses, without using the aggregate router. */
function strips(root) {
  const result = [];
  root.windows.each(({ tabs, shell }) => {
    if (shell.window.shown) result.push(tabs.list.map((tab) => [tab.url, !!tab.pinned, tab.id === tabs.activeTabId]));
  });
  return result;
}

/** Come back through the startup path twice, as when the control socket reconnects. */
async function restart(t, file) {
  const { root, primary } = desktop(t, file);
  root.sessionTabs.restore();
  root.sessionTabs.restore();
  await flush();
  assert.equal(root.windows.current, primary);
  return root;
}

/** Two independently selected tabs, matching URLs and a moved tab owned by its final destination. */
async function workspace(t, file) {
  const { root, primary } = desktop(t, file);
  const pinned = primary.tabs.createTab('https://same.test/');
  primary.tabs.find(pinned).pinned = true;
  const moved = primary.tabs.createTab('https://moved.test/');
  await root.windows.newWindow();
  const other = root.windows.current;
  const second = other.tabs.createTab('https://same.test/');
  other.tabs.find(second).pinned = true;
  root.windows.transfer(primary, other, primary.tabs.find(moved));
  primary.tabs.createTab('https://left.test/', false);
  primary.tabs.activateTab(pinned);
  other.shell.window.focus();
  root.windows.select(primary);
  return { root, primary, other };
}

const expected = [
  [
    ['https://same.test/', true, false],
    ['https://moved.test/', false, true],
  ],
  [
    ['https://same.test/', true, true],
    ['https://left.test/', false, false],
  ],
];

it('an update and a second restart preserve windows, native focus, selections, pins and moved tabs', async (t) => {
  const file = memoryFile();
  const { root, primary, other } = await workspace(t, file);
  root.electron.autoUpdater.emit('before-quit-for-update');
  primary.shell.window.close();
  other.shell.window.close();
  const restored = await restart(t, file);
  assert.deepEqual(strips(restored), expected);
  restored.callGuard.commit();
  restored.windows.each((scope) => scope.shell.window.close());
  assert.deepEqual(strips(await restart(t, file)), expected);
});

it('a deferred save during staggered update teardown cannot replace the complete session', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const file = memoryFile();
  const { root, primary, other } = await workspace(t, file);
  root.electron.autoUpdater.emit('before-quit-for-update');
  primary.shell.window.close();
  t.mock.timers.tick(SESSION_SAVE_DELAY_MS);
  other.shell.window.close();
  assert.deepEqual(strips(await restart(t, file)), expected);
});

/** The second group is pinned to exercise recovery at the front of the initial strip. */
function savedGroups() {
  const windows = ['first', 'second', 'third'].map((name) => ({
    urls: ['https://' + name + '.test/'],
    active: 0,
    pinned: name === 'second' ? 1 : 0,
  }));
  return memoryFile({ partition: 'persist:oya-browser', windows, focused: 0 });
}

it('a failed paint recovers only that group, keeping selection and showing later windows', async (t) => {
  const { root } = desktop(t, savedGroups());
  const create = root.windows.create.bind(root.windows);
  t.mock.method(
    root.windows,
    'create',
    () => {
      const scope = create();
      scope.shell.painted = async () => {
        throw Error('failed paint');
      };
      return scope;
    },
    { times: 1 },
  );
  root.sessionTabs.restore();
  await flush();
  assert.equal(root.windows.normalWindows().length, 2);
  assert.deepEqual(strips(root), [
    [
      ['https://second.test/', true, false],
      ['https://first.test/', false, true],
    ],
    [['https://third.test/', false, true]],
  ]);
});

it('a native constructor failure leaves no phantom owner or lost tabs', async (t) => {
  const { root } = desktop(t, savedGroups());
  const Window = root.electron.BrowserWindow;
  root.electron.BrowserWindow = class extends Window {
    constructor(options) {
      super(options);
      root.electron.BrowserWindow = Window;
      throw Error('no native window');
    }
  };
  root.sessionTabs.restore();
  await flush();
  assert.equal(root.windows.normalWindows().length, 2);
  assert.equal(root.tabs.list.length, 3);
  assert.deepEqual(
    strips(root).map((strip) => strip.length),
    [2, 1],
  );
});

it('a different profile before first paint discards unshown windows without replaying their pages', async (t) => {
  const { root } = desktop(t, savedGroups());
  root.sessionTabs.restore();
  assert.equal(root.windows.normalWindows().length, 3);
  root.persona.partitionName = () => 'persist:other';
  await flush();
  assert.equal(root.windows.normalWindows().length, 1);
  assert.deepEqual(strips(root), [[['https://first.test/', false, true]]]);
});

it('incognito focus and empty home windows cannot replace the normal workspace', async (t) => {
  const file = memoryFile();
  const { root } = await workspace(t, file);
  await root.windows.newWindow();
  const hidden = root.windows.create(undefined, root.electron.session.fromPartition('private'));
  hidden.tabs.createTab('https://private.test/');
  hidden.shell.window.focus();
  root.sessionTabs.flush();
  assert.equal(JSON.stringify(file.read()).includes('private.test'), false);
  assert.deepEqual(strips(await restart(t, file)), expected);
});

it('governed sessions neither save nor reopen desktop work', async (t) => {
  const file = savedGroups();
  const before = file.read();
  const { root } = desktop(t, file);
  root.governance.configuration = { policies: [] };
  root.sessionTabs.restore();
  assert.equal(root.windows.normalWindows().length, 1);
  assert.equal(root.tabs.list[0].home, true);
  root.tabs.createTab('https://other.test/');
  root.sessionTabs.flush();
  assert.deepEqual(file.read(), before);
});

it('closing a single window deliberately removes it from the next normal quit', async (t) => {
  const file = memoryFile();
  const { root, primary, other } = await workspace(t, file);
  primary.shell.window.close();
  root.callGuard.commit();
  other.shell.window.close();
  assert.deepEqual(strips(await restart(t, file)), [expected[0]]);
});

it('a delayed paint failure recovers in a surviving normal window if the initial window closed', async (t) => {
  const file = savedGroups();
  const { root, primary } = desktop(t, file);
  const pending = Promise.withResolvers<void>();
  const create = root.windows.create.bind(root.windows);
  t.mock.method(
    root.windows,
    'create',
    () => {
      const scope = create();
      scope.shell.painted = () => pending.promise;
      return scope;
    },
    { times: 1 },
  );
  root.sessionTabs.restore();
  await flush();
  primary.shell.window.close();
  pending.reject(Error('timed out'));
  await flush();
  assert.deepEqual(strips(root), [
    [
      ['https://second.test/', true, false],
      ['https://third.test/', false, true],
    ],
  ]);
  root.sessionTabs.flush();
  assert.deepEqual(file.read().urls, ['https://second.test/', 'https://third.test/']);
});

/** Hold each hidden window until the preceding one fails and the original has been closed. */
async function deferredGroups(t, file) {
  file.read().windows.push({ urls: ['https://fourth.test/'], active: 0 });
  const { root, primary } = desktop(t, file);
  const paints = Array.from({ length: 3 }, () => Promise.withResolvers<void>());
  const create = root.windows.create.bind(root.windows);
  let i = 0;
  t.mock.method(root.windows, 'create', () => {
    const scope = create();
    const pending = paints[i++];
    scope.shell.painted = () => pending.promise;
    return scope;
  });
  root.sessionTabs.restore();
  primary.shell.window.close();
  paints[0].reject(Error('failed first'));
  await flush();
  paints[1].reject(Error('failed second'));
  await flush();
  return { root, ready: () => paints[2].resolve() };
}

it('chained paint failures recover in the first surviving visible window', async (t) => {
  const file = savedGroups();
  const { root, ready } = await deferredGroups(t, file);
  root.sessionTabs.flush();
  assert.equal(file.read().windows.length, 3, 'deferred groups survive a quit before the final paint');
  ready();
  await flush();
  assert.deepEqual(strips(root), [
    [
      ['https://second.test/', true, false],
      ['https://fourth.test/', false, true],
      ['https://third.test/', false, false],
    ],
  ]);
});

it('a failed native tab during recovery keeps all uncreated pages across quit and restart', async (t) => {
  const file = savedGroups();
  file.read().windows[1].urls.push('https://later.test/');
  const { root, ready } = await deferredGroups(t, file);
  const survivor = root.windows.current;
  const create = survivor.tabs.createTab.bind(survivor.tabs);
  t.mock.method(survivor.tabs, 'createTab', (url, show) => {
    if (url === 'https://later.test/') throw Error('native view unavailable');
    return create(url, show);
  });
  ready();
  await flush();
  root.callGuard.commit();
  survivor.shell.window.close();
  assert.deepEqual(strips(await restart(t, file)), [
    [
      ['https://second.test/', true, false],
      ['https://fourth.test/', false, true],
    ],
    [['https://later.test/', false, true]],
    [['https://third.test/', false, true]],
  ]);
});
