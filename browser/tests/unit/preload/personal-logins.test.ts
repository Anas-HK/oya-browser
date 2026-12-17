/** Verify the isolated top-frame handoff against synthetic forms without touching a website. */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { installPersonalLogins } from '../../../src/preload/personal-logins.ts';
import { LOGIN_FILL } from '../../../src/shared/personal-logins.ts';

const origin = 'https://example.invalid';

/** Isolated globals stand in for one disposable sandboxed document. */
function page(t: TestContext, main = true) {
  const form = { method: 'post', action: origin + '/login', querySelector: () => null };
  const input = (type: string, left: number) => ({
    form,
    type,
    value: '',
    autocomplete: '',
    isConnected: true,
    readOnly: false,
    matches: () => false,
    checkVisibility: () => true,
    getBoundingClientRect: () => ({ left, top: 0, width: 2, height: 2 }),
    dispatchEvent: (_event: Event) => true,
  });
  const password = input('password', 4),
    username = input('email', 0);
  const inputs = [username, password];
  const overrides: unknown[] = [];
  const document = {
    hidden: false,
    querySelectorAll: (query: string) => (query === 'input' ? inputs : overrides),
    elementFromPoint: (x: number) => (x === 1 ? username : password),
  };
  const window = Object.assign(new EventTarget(), { isSecureContext: true });
  const location = new URL(origin);
  const globals = { window, location, document };
  Object.assign(globalThis, globals);
  Object.assign(process, { isMainFrame: main });
  t.after(() => {
    for (const name of Object.keys(globals)) Reflect.deleteProperty(globalThis, name);
    Reflect.deleteProperty(process, 'isMainFrame');
  });
  const value = randomUUID();
  const calls: string[] = [];
  const done = Promise.withResolvers<boolean>();
  const ipc = Object.assign(new EventEmitter(), {
    invoke: async (channel: string) => {
      calls.push(channel);
      return { origin, password: value, username: 'Account' };
    },
    send: (_channel: string, _id: string, ok: boolean) => done.resolve(ok),
  });
  installPersonalLogins(ipc as any);
  const fill = () => {
    ipc.emit(LOGIN_FILL.request, {}, randomUUID(), origin);
    return done.promise;
  };
  return { password, username, form, window, location, inputs, document, ipc, fill, value, calls, overrides };
}

test('an iframe never installs a password receiver', (t) => {
  const f = page(t, false);
  assert.equal(f.ipc.listenerCount(LOGIN_FILL.request), 0);
});

test('only a targeted request fills the form and leaving clears the password', async (t) => {
  const f = page(t);
  assert.equal(f.calls.length, 0);
  assert.equal(await f.fill(), true);
  assert.deepEqual(f.calls, [LOGIN_FILL.claim]);
  assert.equal(f.username.value, 'Account');
  assert.equal(f.password.value === f.value, true);
  f.window.dispatchEvent(new Event('pagehide'));
  assert.equal(f.password.value, '');
});

for (const reason of [
  'origin',
  'port',
  'GET',
  'destination',
  'hidden',
  'obscured',
  'signup',
  'passwords',
  'accounts',
  'readonly',
  'insecure',
]) {
  test('the preload declines ' + reason + ' before requesting a password', async (t) => {
    const f = page(t);
    const cases = {
      origin: () => {
        f.location.host = 'sub.example.invalid';
      },
      port: () => {
        f.location.port = '8443';
      },
      GET: () => {
        f.form.method = 'get';
      },
      destination: () => {
        f.form.action = 'https://elsewhere.invalid';
      },
      hidden: () => {
        f.document.hidden = true;
      },
      obscured: () => {
        f.password.checkVisibility = () => false;
      },
      signup: () => {
        f.password.autocomplete = 'new-password';
      },
      passwords: () => f.inputs.push({ ...f.password }),
      accounts: () => f.inputs.push(f.username),
      readonly: () => {
        f.password.readOnly = true;
      },
      insecure: () => {
        f.window.isSecureContext = false;
      },
    };
    cases[reason]();
    assert.equal(await f.fill(), false);
    assert.equal(f.calls.length, 0);
  });
}

test('a field swapped or obscured during username input cannot receive a password', async (t) => {
  const f = page(t);
  f.username.dispatchEvent = () => {
    f.password.checkVisibility = () => false;
    return true;
  };
  assert.equal(await f.fill(), false);
  assert.equal(f.password.value, '');
});

for (const attribute of ['formaction', 'formmethod']) {
  test('an external submitter with ' + attribute + ' prevents a credential claim', async (t) => {
    const f = page(t);
    f.overrides.push({ form: f.form, [attribute]: attribute === 'formaction' ? 'https://elsewhere.invalid' : 'get' });
    assert.equal(await f.fill(), false);
    assert.equal(f.calls.length, 0);
  });
}

for (const action of ['route', 'form', 'submitter']) {
  test('a changed ' + action + ' during username entry revokes the password fill', async (t) => {
    const f = page(t);
    f.username.dispatchEvent = () => {
      if (action === 'route') f.location.hash = 'other';
      if (action === 'form') f.password.form = f.username.form = { ...f.form };
      if (action === 'submitter') f.overrides.push({ form: f.form, formmethod: 'get' });
      return true;
    };
    assert.equal(await f.fill(), false);
    assert.equal(f.password.value, '');
  });
}

test('a cached document restored after pagehide cannot claim a login', async (t) => {
  const f = page(t);
  f.window.dispatchEvent(new Event('pagehide'));
  assert.equal(await f.fill(), false);
  assert.equal(f.calls.length, 0);
});
