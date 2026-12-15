/** Exercise native clipboard consent through the desktop's real gate, without accessing the system clipboard. */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { fixture as mediaFixture } from '../../support/media-fixture.ts';
import { SitePermissionStore } from '../../../../src/main/app/site-permissions.ts';
import { LibraryMenu } from '../../../../src/main/library/index.ts';
import { ClipboardPermissions } from '../../../../src/main/app/clipboard-permissions.ts';

const origin = 'https://remote.test:8443';
const frame = { isMainFrame: true, requestingUrl: origin + '/room?private=1' };

/** A real consent queue with switchable tab, window, profile and foreground state. */
function fixture() {
  const { state, contents, deps, service, prompts, file } = mediaFixture();
  state.url = frame.requestingUrl;
  const focus = { page: true, window: true };
  const page = Object.assign(contents, { isFocused: () => focus.page, session: {} }) as any;
  const window = { isFocused: () => focus.window, isDestroyed: () => false };
  const owner = { shell: { window }, tabs: Object.assign(deps.tabs, { privateSession: false }) };
  const tabs = [{ view: { webContents: page } }];
  const windows = { ownerOfContents: () => owner, allTabs: () => tabs };
  const config = { values: { provider: '' } };
  const persona = Object.assign(deps.persona, { policyEpoch: Symbol() });
  Object.assign(deps, { windows, config, mediaPermissions: service });
  deps.electron.dialog.showMessageBox = async (...args) => {
    prompts.push(args.at(-1));
    return { response: state.response };
  };
  const clipboard = new ClipboardPermissions(deps as any);
  deps.sitePermissions = new SitePermissionStore(file, clipboard);
  const request = () => clipboard.request(page, frame);
  const check = () => clipboard.check(page, origin, frame);
  return {
    tabs,
    file,
    service,
    request,
    check,
    page,
    prompts,
    clipboard,
    focus,
    owner,
    windows,
    config,
    persona,
    state,
    deps,
  };
}

it('asks once for this document, displays only the origin and defaults to Block', async () => {
  const f = fixture();
  assert.equal(f.check(), false);
  assert.deepEqual(f.prompts, []);
  assert.deepEqual(await Promise.all([f.request(), f.request()]), [true, true]);
  assert.equal(f.check(), true);
  assert.equal(await f.request(), true);
  assert.equal(f.prompts.length, 1);
  const [box] = f.prompts;
  assert.equal(box.message, 'Allow clipboard access?');
  assert.ok(box.detail.startsWith(origin + ' '));
  assert.ok(!box.detail.includes('private'));
  assert.match(box.detail, /read and replace/);
  assert.match(box.detail, /Forget site permissions/);
  assert.deepEqual([box.buttons, box.defaultId, box.cancelId], [['Block', 'Allow'], 0, 0]);
  assert.deepEqual(f.file.read() ?? {}, {});
  assert.equal(f.service.gate.inCall(f.page), false);
});

it('Block stops concurrent and sequential polls until the document changes', async () => {
  const f = fixture();
  f.state.response = 0;
  assert.deepEqual(await Promise.all([f.request(), f.request()]), [false, false]);
  assert.equal(f.prompts.length, 1);
  assert.equal(f.check(), false);
  f.state.response = 1;
  assert.equal(await f.request(), false);
  assert.equal(f.prompts.length, 1);
  f.page.emit('did-navigate');
  assert.equal(await f.request(), true);
  assert.equal(f.prompts.length, 2);
});

it('a failed native dialog settles all requests without granting access', async () => {
  const f = fixture();
  const ask = f.deps.electron.dialog.showMessageBox;
  f.deps.electron.dialog.showMessageBox = async () => {
    throw Error('unavailable');
  };
  assert.deepEqual(await Promise.all([f.request(), f.request()]), [false, false]);
  assert.equal(f.check(), false);
  f.deps.electron.dialog.showMessageBox = ask;
  assert.equal(await f.request(), true);
});

it('refuses workers, missing details, subframes and mismatched origins even after Allow', async () => {
  const { clipboard, page, request, prompts } = fixture();
  await request();
  assert.equal(clipboard.check(null, origin, frame), false);
  assert.equal(clipboard.check(page, 'https://remote.test', frame), false);
  for (const details of [
    undefined,
    {},
    { ...frame, isMainFrame: false },
    { ...frame, requestingUrl: 'https://other.test' },
  ]) {
    assert.equal(clipboard.check(page, origin, details as any), false);
    assert.equal(await clipboard.request(page, details as any), false);
  }
  assert.equal(prompts.length, 1);
});

it('an insecure top-level site never prompts', async () => {
  const f = fixture();
  f.state.url = 'http://remote.test/';
  assert.equal(await f.clipboard.request(f.page, { ...frame, requestingUrl: f.state.url }), false);
  assert.deepEqual(f.prompts, []);
});

it('same-document navigation keeps consent but same-URL reload requires a new decision', async () => {
  const f = fixture();
  await f.request();
  f.page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
  assert.equal(f.check(), true);
  f.page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  assert.equal(f.check(), true, 'an uncommitted navigation keeps the current document');
  assert.equal(await f.request(), true);
  assert.equal(f.prompts.length, 1);
  f.page.emit('did-navigate');
  assert.equal(f.check(), false);
  assert.equal(await f.request(), true);
  assert.equal(f.prompts.length, 2);
});

it('refuses restricted contexts before and after approval', async () => {
  for (const restrict of [
    (f) => (f.state.interactive = false),
    (f) => (f.state.destroyed = true),
    (f) => (f.state.crashed = true),
    (f) => (f.focus.page = false),
    (f) => (f.focus.window = false),
    (f) => (f.owner.tabs.privateSession = true),
    (f) => (f.owner.tabs.getActiveView = () => null),
    (f) => (f.deps.governance.configuration = {}),
    (f) => (f.config.values.provider = 'cloud'),
  ]) {
    for (const approved of [false, true]) {
      const f = fixture();
      if (approved) await f.request();
      restrict(f);
      assert.equal(await f.request(), false);
      assert.equal(f.check(), false);
      assert.equal(f.prompts.length, Number(approved));
    }
  }
});

it('never transfers a grant to another profile, session or window', async () => {
  for (const move of [
    (f) => (f.persona.policyEpoch = Symbol()),
    (f) => (f.page.session = {}),
    (f) => (f.windows.ownerOfContents = () => ({ ...f.owner })),
  ]) {
    const f = fixture();
    await f.request();
    move(f);
    assert.equal(f.check(), false);
  }
});

it('invalidates an outstanding Allow when focus, control or the document changes', async () => {
  for (const change of [
    (f) => (f.focus.window = false),
    (f) => (f.state.interactive = false),
    (f) => f.page.emit('did-navigate'),
    (f) => f.page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false }),
  ]) {
    const f = fixture();
    f.deps.electron.dialog.showMessageBox = async () => {
      change(f);
      return { response: 1 };
    };
    assert.equal(await f.request(), false);
    f.state.interactive = f.focus.window = true;
    assert.equal(f.check(), false);
  }
});

it('a stale queued read cannot block the replacement document’s first read', async () => {
  const f = fixture();
  const hold = Promise.withResolvers<boolean>();
  const busy = f.service.gate.locked(
    () => true,
    () => hold.promise,
  );
  f.service.gate.watch(f.page);
  f.page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  const stale = f.request();
  f.page.emit('did-navigate');
  const fresh = f.request();
  hold.resolve(true);
  await busy;
  assert.deepEqual(await Promise.all([stale, fresh]), [false, true]);
  assert.equal(f.prompts.length, 1);
});

it('Forget resets both clipboard choices through the library menu even with the tab in the background', async () => {
  for (const response of [0, 1]) {
    const f = fixture();
    f.state.response = response;
    await f.request();
    f.focus.page = false;
    let item;
    Object.assign(f.deps.electron, {
      Menu: {
        buildFromTemplate: ([entry]) => {
          item = entry;
          return { popup() {} };
        },
      },
    });
    const menu = new LibraryMenu(f.deps as any);
    menu.manage('bookmarks');
    assert.equal(item.enabled, true);
    assert.equal(item.label, 'Forget site permissions (1 site)');
    item.click();
    menu.manage('bookmarks');
    assert.equal(item.enabled, false);
    f.focus.page = true;
    assert.equal(f.check(), false);
    await f.request();
    assert.equal(f.prompts.length, 2);
  }
});

it('counts each live origin once across windows and saved permissions, scoped to the current profile', async () => {
  const f = fixture();
  const store = f.deps.sitePermissions;
  await f.request();
  const other = Object.assign(Object.create(f.page), { id: 2 });
  f.tabs.push({ view: { webContents: other } });
  f.owner.tabs.getActiveView = () => ({ webContents: other });
  await f.clipboard.request(other, frame);
  store.grant('persist:one', origin, ['audio']);
  store.grant('persist:one', 'https://other.test', ['notifications']);
  assert.deepEqual(store.origins('persist:one'), [origin, 'https://other.test']);
  assert.deepEqual(store.origins('persist:two'), []);
  store.forget('persist:two');
  assert.equal(f.clipboard.check(other, origin, frame), true);
  store.forget('persist:one');
  assert.equal(f.clipboard.check(other, origin, frame), false);
  f.owner.tabs.getActiveView = () => ({ webContents: f.page });
  assert.equal(f.check(), false);
});

it('Forget invalidates active and queued answers without blocking a fresh decision', async () => {
  const f = fixture();
  const hold = Promise.withResolvers<Awaited<ReturnType<typeof f.deps.electron.dialog.showMessageBox>>>();
  const show = f.deps.electron.dialog.showMessageBox;
  f.deps.electron.dialog.showMessageBox = () => hold.promise;
  const first = f.request(),
    queued = f.request();
  f.deps.sitePermissions.forget('persist:one');
  f.deps.electron.dialog.showMessageBox = show;
  const fresh = f.request();
  hold.resolve({ response: 1 });
  assert.deepEqual(await Promise.all([first, queued, fresh]), [false, false, true]);
  assert.equal(f.prompts.length, 1);
  assert.equal(f.check(), true);
});

it('a replaced, closed or reprofiled document no longer contributes to the menu count', async () => {
  for (const replace of [
    (f) => f.page.emit('did-navigate'),
    (f) => f.tabs.pop(),
    (f) => (f.persona.policyEpoch = Symbol()),
  ]) {
    const f = fixture();
    await f.request();
    replace(f);
    assert.deepEqual(f.deps.sitePermissions.origins('persist:one'), []);
  }
});
