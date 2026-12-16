/** Cross-module desktop consent tests exercise the real repository and shell/isolated IPC boundaries. */
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { loginOwner } from '../../../../src/main/personal-logins/access.ts';
import { LoginStore, PersonalLogins } from '../../../../src/main/personal-logins/index.ts';
import { DesktopControl } from '../../../../src/main/control/control-state.ts';
import { RecordingStart } from '../../../../src/main/recording/start.ts';
import { CommandRunner } from '../../../../src/main/connection/commands.ts';
import { ShellIpc, registerIpc } from '../../../../src/main/ipc/index.ts';
import { buildBridge } from '../../../../src/preload/bridge.ts';
import { PasswordViewModel } from '../../../../src/renderer/features/passwords/view-model.ts';
import { LOGIN_FILL, type LoginList } from '../../../../src/shared/personal-logins.ts';
import { OFFER_TIMEOUT_MS, EDIT_TIMEOUT_MS, FILL_TIMEOUT_MS } from '../../../../src/main/personal-logins/constants.ts';
import { fixture } from '../../support/passkey-fixture.ts';
import { vaultFixture } from '../../support/login-vault.ts';

const origin = 'https://login.invalid';
const entry = { origin, username: 'Example account', password: randomUUID() };

/** Real window, profile and consent checks over deterministic native events and encrypted scratch storage. */
function signedIn(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  const { owner: scope, deps, contents, details, tab, window } = fixture();
  const { store, safe, root } = vaultFixture(t);
  const ipc = new EventEmitter() as any;
  ipc.handle = ipc.on.bind(ipc);
  const shell = new EventEmitter();
  const events = new EventEmitter();
  const page = Object.assign(contents, {
    mainFrame: details.frame,
    url: origin + '/login',
    getURL: () => page.url,
    isLoadingMainFrame: () => false,
  });
  page.mainFrame.origin = origin;
  page.mainFrame.send = (...args) => events.emit(...args);
  tab.protection = 'protected';
  Object.assign(scope, deps, {
    recorder: { recording: false },
    config: { values: { apiKey: randomUUID() } },
    overlays: { names: new Set() },
  });
  Object.assign(scope.shell, { browsingMode: true, alive: () => true, send: shell.emit.bind(shell) });
  Object.assign(scope.persona, { session: () => page.session, active: { id: 'example' } });
  scope.electron.ipcMain = ipc;
  scope.agentTab.claimed = () => [];
  const control = new DesktopControl({
    changed: () => {},
    send: () => false,
    automationPaused: () => !!scope.personalLogins?.protected,
  });
  scope.control = control;
  const service = new PersonalLogins(scope, store);
  Object.assign(scope, { personalLogins: service, control, dialogs: { takeNotes: () => null } });
  t.after(() => {
    service.reset();
    control.dispose();
  });
  service.watch(tab);
  page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  page.emit('did-navigate');
  const run = (cmd: any) => service.run(scope, cmd) as Promise<any>;
  const start = async () => {
    const { ticket } = await run({ op: 'manage' });
    const saved = await run({ op: 'save', ticket, entry });
    const pick = await run({ op: 'pick' });
    const id = saved.rows[0].id;
    const fill = () => run({ op: 'fill', ticket: pick.ticket, id });
    return { pick, saved, id, fill };
  };
  const sender = { sender: page, senderFrame: page.mainFrame };
  const claim = (token: string, event = sender) => ipc.listeners(LOGIN_FILL.claim)[0](event, token);
  const reply = (token: string, ok = true) => ipc.emit(LOGIN_FILL.finished, sender, token, ok);
  return { root, scope, window, events, control, page, tab, safe, shell, service, run, start, claim, reply, sender };
}

test('management and site picker replies contain only account labels and a selection', async (t) => {
  const { start, run } = signedIn(t);
  const { saved, pick } = await start();
  for (const view of [saved, pick]) {
    assert.deepEqual(Object.keys(view.rows[0]).sort(), ['id', 'origin', 'username']);
    assert.equal(JSON.stringify(view).includes(entry.password), false);
  }
  assert.deepEqual(await run({ op: 'remove', ticket: pick.ticket, id: pick.rows[0].id }), { error: 'invalid' });
});

test('multiple accounts, duplicate protection, edit and delete stay on the approved origin', async (t) => {
  const { run } = signedIn(t);
  const { ticket } = await run({ op: 'manage' });
  const save = (changes = {}) => run({ op: 'save', ticket, entry: { ...entry, ...changes } });
  const first = await save();
  const id = first.rows[0].id;
  assert.equal((await save()).error, 'duplicate');
  assert.equal((await save({ username: 'Second' })).rows.length, 2);
  assert.equal((await save({ id, username: 'Renamed', password: '' })).rows[0].username, 'Renamed');
  assert.equal((await save({ id, origin: 'https://another.invalid', password: '' })).error, 'invalid');
  assert.equal((await run({ op: 'remove', ticket, id })).rows.length, 1);
  assert.equal((await run({ op: 'manage' })).rows[0].username, 'Second');
});

test('an exact HTTPS origin is required including scheme, host and port', async (t) => {
  const { start, page, run } = signedIn(t);
  await start();
  for (const other of ['https://sub.login.invalid', origin + ':8443']) {
    page.url = other;
    page.mainFrame.origin = other;
    assert.equal((await run({ op: 'pick' })).rows.length, 0);
  }
  for (const address of ['file:///test', 'http://login.invalid', 'https://user@login.invalid']) {
    page.url = address;
    assert.equal((await run({ op: 'pick' })).error, 'target');
  }
});

test('a website, subframe or different shell cannot manage or claim the selected login', async (t) => {
  const { scope, run, start, events, claim, reply, sender } = signedIn(t);
  scope.windows.fromContents = () => undefined;
  assert.throws(() => new ShellIpc(scope).requireShell(sender as any), /Only the Oya workspace/);
  const { fill, pick, id } = await start();
  assert.equal((await run({ op: 'fill', ticket: randomUUID(), id })).error, 'stale');
  assert.equal((await scope.personalLogins.run({ ...scope }, { op: 'fill', ticket: pick.ticket, id })).error, 'stale');
  events.once(LOGIN_FILL.request, (token) => {
    assert.equal(claim(token, { ...sender, senderFrame: {} }), null);
    assert.equal(claim(token, { ...sender, sender: {} as any }), null);
    assert.equal(claim(randomUUID()), null);
    reply(token, false);
  });
  assert.equal((await fill()).error, 'target');
});

test('only one authorized claim succeeds and the page stays protected until a full navigation', async (t) => {
  const { start, claim, reply, events, service, page, control, scope } = signedIn(t);
  const { fill } = await start();
  events.once(LOGIN_FILL.request, (token, site) => {
    assert.equal(site, origin);
    assert.equal(claim(token)?.password === entry.password, true);
    assert.equal(claim(token), null);
    reply(token);
  });
  assert.deepEqual(await fill(), { done: true });
  assert.equal(service.protected, true);
  await assert.rejects(control.beginLocalCommand(), /paused/);
  await assert.rejects(new RecordingStart({ deps: scope } as any).start(false, 'desktop'), /signing in/);
  scope.dialogs.takeNotes = () => 'private alert';
  const result = await new CommandRunner(scope).runLocal('request', 'local', 'read_page');
  assert.equal(result.ok, false);
  assert.equal(result.data === null, true);
  page.emit('did-navigate-in-page', {}, origin + '/account', true);
  assert.equal(service.protected, true);
  page.emit('did-navigate');
  assert.equal(service.protected, false);
  (await control.beginLocalCommand())();
});

test('unhandled, late or locked claims never return a credential', async (t) => {
  const { start, claim, events, safe, service } = signedIn(t);
  const { fill } = await start();
  let token = '';
  events.on(LOGIN_FILL.request, (value) => {
    token = value;
  });
  const result = fill();
  t.mock.timers.tick(FILL_TIMEOUT_MS);
  assert.equal((await result).error, 'target');
  assert.equal(claim(token), null);
  const another = fill();
  safe.isEncryptionAvailable = () => false;
  assert.equal(claim(token), null);
  assert.ok((await another).error);
  assert.equal(service.protected, false);
});

for (const reason of [
  'navigation',
  'history',
  'account',
  'profile',
  'control',
  'recording',
  'blur',
  'close',
  'timeout',
  'tab',
  'replacement',
]) {
  test('a pending fill cannot survive ' + reason, async (t) => {
    const f = signedIn(t);
    const { fill } = await f.start();
    let pending = '';
    f.events.once(LOGIN_FILL.request, (token) => {
      pending = token;
    });
    const result = fill();
    const revoke = {
      navigation: () => f.page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false }),
      history: () => f.page.emit('did-navigate-in-page', {}, origin + '/#next', true),
      account: () => {
        f.scope.config.values.apiKey = randomUUID();
      },
      profile: () => {
        f.scope.persona.policyEpoch = Symbol();
        f.service.sync();
      },
      control: () => {
        f.control.localClient(1);
        f.control.localClient(-1);
      },
      recording: () => {
        f.scope.recorder.recording = true;
        f.service.sync();
      },
      blur: () => f.window.emit('blur'),
      close: () => f.page.emit('destroyed'),
      timeout: () => t.mock.timers.tick(EDIT_TIMEOUT_MS),
      tab: () => {
        f.scope.tabs.activeTabId = 0;
        f.scope.windows.tabEvents.changed();
      },
      replacement: () => {
        f.page.mainFrame = { ...f.page.mainFrame };
        t.mock.timers.tick(FILL_TIMEOUT_MS);
      },
    };
    revoke[reason]();
    assert.equal(f.claim(pending), null);
    assert.ok((await result).error);
    assert.equal(f.service.protected, false);
  });
}

test('recorded, incognito, cloud, governed and non-interactive contexts cannot open settings', async (t) => {
  const { scope, run } = signedIn(t);
  for (const [target, key, value] of [
    [scope.tabs, 'privateSession', {}],
    [scope.recorder, 'recording', true],
    [scope.governance, 'configuration', {}],
    [scope.config.values, 'provider', 'hosted'],
    [scope.control, 'busy', true],
    [scope.control, 'localClients', 1],
    [scope.persona, 'active', null],
  ]) {
    const before = target[key];
    target[key] = value;
    assert.equal((await run({ op: 'manage' })).error, 'unavailable');
    target[key] = before;
  }
});

test('a recent native sign-in gesture offers manual entry only, then expires or dismisses without saving', async (t) => {
  const { shell, page, run } = signedIn(t);
  const offers: LoginList[] = [];
  shell.on('personal-login-offer', (list) => offers.push(list));
  const leave = (gesture: boolean, site = origin) => {
    page.url = origin + '/login';
    if (gesture) page.emit('before-input-event', {}, { key: 'Enter', type: 'keyDown' });
    page.url = site + '/account';
    page.isLoadingMainFrame = () => true;
    page.emit('did-finish-load');
    page.isLoadingMainFrame = () => false;
    page.emit('did-stop-loading');
  };
  leave(false);
  leave(true, 'https://redirect.invalid');
  assert.equal(offers.length, 0);
  leave(true);
  assert.equal(offers[0].origin, origin);
  t.mock.timers.tick(OFFER_TIMEOUT_MS);
  assert.equal((await run({ op: 'save', ticket: offers[0].ticket, entry })).error, 'stale');
  leave(true);
  const ticket = offers[1].ticket;
  await run({ op: 'dismiss', ticket });
  assert.equal((await run({ op: 'save', ticket, entry })).error, 'stale');
  assert.equal((await run({ op: 'manage' })).rows.length, 0);
});

/** The window sends only its own main-frame events through the actual preload and shell registration. */
function windowModel(scope: any) {
  const sender = { mainFrame: {} };
  scope.shell.window.webContents = sender;
  scope.windows.fromContents = (source: object) => (source === sender ? scope : undefined);
  const events = new EventEmitter();
  scope.shell.send = (name: string, data: unknown) => events.emit(name, {}, data);
  const event = { sender, senderFrame: sender.mainFrame };
  registerIpc(scope);
  const invoke = async (channel: string, ...args: unknown[]) =>
    scope.electron.ipcMain.listeners(channel)[0](event, ...args);
  return new PasswordViewModel(buildBridge(Object.assign(events, { invoke }), () => false));
}

test('settings through the real shell IPC and vault never show another account’s password or stale drafts', async (t) => {
  const { scope, window } = signedIn(t);
  const vm = windowModel(scope);
  t.after(() => vm.dispose());
  await vm.open('manage');
  vm.edit('add');
  const saved = Promise.withResolvers<void>();
  const stop = vm.subscribe(() => {
    if (!vm.state.busy) saved.resolve();
  });
  vm.save(entry);
  await saved.promise;
  stop();
  assert.equal(vm.state.list?.rows[0]?.username, entry.username);
  assert.equal(JSON.stringify(vm.state).includes(entry.password), false);
  vm.edit('edit', vm.state.list!.rows[0].id);
  window.emit('blur');
  assert.equal(vm.state.editor, undefined);
  assert.equal(vm.state.list, undefined);
  const original = scope.config.values.apiKey;
  scope.config.values.apiKey = randomUUID();
  await vm.open('manage');
  assert.equal(vm.state.list?.rows.length, 0);
  scope.config.values.apiKey = original;
  await vm.open('manage');
  assert.equal(vm.state.list?.rows.length, 1);
});

for (const route of ['CDP', 'MCP', 'server']) {
  test('a ' + route + ' handoff requires a clean load after automation has left', async (t) => {
    const { control, page, run } = signedIn(t);
    assert.ok((await run({ op: 'pick' })).ticket);
    const detach = {
      CDP: async () => {
        control.localClient(1);
        return () => control.localClient(-1);
      },
      MCP: () => control.beginLocalCommand(),
      server: async () => {
        control.connect({ mode: 'agent' });
        return () => control.disconnect();
      },
    };
    const stop = await detach[route]();
    const navigate = { isMainFrame: true, isSameDocument: false };
    page.emit('did-start-navigation', navigate);
    stop();
    assert.equal((await run({ op: 'pick' })).error, 'reload');
    page.emit('did-navigate');
    assert.equal((await run({ op: 'pick' })).error, 'reload');
    page.emit('did-navigate-in-page', {}, origin + '#profile', true);
    assert.equal((await run({ op: 'pick' })).error, 'reload');
    page.emit('did-start-navigation', navigate);
    page.emit('did-navigate');
    assert.ok((await run({ op: 'pick' })).ticket);
  });
}

test('a rejected replacement cannot silently keep the old password on retry and restart', async (t) => {
  const { scope, run, root, safe } = signedIn(t);
  const { ticket } = await run({ op: 'manage' });
  const { rows } = await run({ op: 'save', ticket, entry });
  const id = rows[0].id;
  const username = 'Already saved';
  await run({ op: 'save', ticket, entry: { ...entry, username } });
  const vm = windowModel(scope);
  t.after(() => vm.dispose());
  await vm.open('manage');
  vm.edit('edit', id);
  const replacement = randomUUID();
  const submit = async (name: string, password: string) => {
    vm.save({ id, origin, username: name, password });
    await new Promise((resolve) => setImmediate(resolve));
  };
  await submit(username, replacement);
  assert.equal(vm.state.error, 'duplicate');
  await submit('Updated', '');
  assert.equal(vm.state.editor, 'edit');
  assert.equal(vm.state.reenter, true);
  assert.equal(vm.state.list?.rows[0].username, entry.username);
  await submit('Updated', replacement);
  assert.equal(vm.state.editor, undefined);
  assert.equal(vm.state.reenter, false);
  vm.close();
  const reopened = new LoginStore(root, safe).read(loginOwner(scope));
  const saved = reopened.rows.find((row) => row.id === id)!;
  assert.equal(saved.username, 'Updated');
  assert.equal(saved.password === replacement, true);
});
