/** User consent, native overlay ordering and draft lifetimes on the trusted desktop. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { PasswordViewModel } from '../../../../../src/renderer/features/passwords/view-model.ts';
import type { LoginCommand, LoginList, LoginReply } from '../../../../../src/shared/personal-logins.ts';

const list: LoginList = { ticket: randomUUID(), origin: 'https://example.invalid', rows: [] };

/** Use only fixed replies, saving command types rather than retaining submitted fields. */
function model(answer: (command: LoginCommand) => Promise<LoginReply> = async () => list) {
  const calls: string[] = [];
  let close: (ticket: string) => void, offer: (event: LoginList) => void;
  const vm = new PasswordViewModel({
    personalLogins: async (cmd) => {
      calls.push(cmd.op);
      return answer(cmd);
    },
    onPersonalLoginClosed: (fn) => {
      close = fn;
      return () => {};
    },
    onPersonalLoginOffer: (fn) => {
      offer = fn;
      return () => {};
    },
    showOverlay: async () => {
      calls.push('show');
    },
    hideOverlay: async () => {
      calls.push('hide');
    },
  });
  return { vm, calls, revoke: () => close(list.ticket), suggest: () => offer(list) };
}

test('settings never open at startup and passwords never enter observable state', async () => {
  const { vm, calls, revoke } = model();
  assert.deepEqual(calls, []);
  await vm.open('manage');
  const password = randomUUID();
  vm.edit('add');
  vm.save({ origin: list.origin!, username: 'example', password });
  assert.equal(JSON.stringify(vm.state).includes(password), false);
  revoke();
  assert.equal(vm.state.list, undefined);
  assert.equal(vm.state.editor, undefined);
  assert.equal(vm.state.error, 'stale');
  vm.dispose();
});

test('dismissing an offer does not save or fill credentials', () => {
  const { vm, calls, suggest } = model();
  suggest();
  assert.equal(vm.state.mode, 'offer');
  vm.close();
  assert.deepEqual(calls, ['dismiss']);
  assert.equal(vm.state.list, undefined);
});

test('the page is remounted before fill and a failed fill returns to the same account picker', async () => {
  const { vm, calls } = model(async (cmd) => (cmd.op === 'fill' ? { error: 'target' } : list));
  await vm.open('pick');
  await vm.fill('visible');
  assert.deepEqual(calls, ['pick', 'show', 'hide', 'fill', 'show']);
  assert.equal(vm.state.visible, true);
  assert.equal(vm.state.error, 'target');
  vm.dispose();
});

test('an opening list abandoned by navigation cannot appear later', async () => {
  const pending = Promise.withResolvers<LoginReply>();
  const { vm, calls } = model(() => pending.promise);
  const open = vm.open('pick');
  vm.close();
  pending.resolve(list);
  await open;
  assert.equal(vm.state.list, undefined);
  assert.equal(vm.state.visible, false);
  assert.equal(calls.includes('show'), false);
  assert.ok(calls.includes('dismiss'));
});

test('a locked keychain never enables a save or fill', async () => {
  const { vm, calls } = model(async () => ({ error: 'locked' }));
  await vm.open('manage');
  vm.save({ origin: list.origin!, username: 'example', password: randomUUID() });
  await vm.fill('anything');
  assert.deepEqual(calls, ['manage']);
  assert.equal(vm.state.error, 'locked');
  vm.dispose();
});
