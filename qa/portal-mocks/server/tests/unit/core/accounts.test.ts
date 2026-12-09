/** The lockout: five wrong passwords lock an account, and the lock lifts after its time instead of lasting forever. */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { LOCKOUT_MIN, MAX_FAILS, PASSWORD, checkPassword, resetAll } from '../../../src/core/index.ts';

/** Milliseconds in a minute. */
const MINUTE = 60_000;

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: 0 });
  resetAll();
});
afterEach(() => mock.timers.reset());

/** Locks provider1 with wrong passwords. */
function lock() {
  for (let i = 0; i < MAX_FAILS; i++) checkPassword('availity', 'provider1', 'wrong');
}

test('five wrong passwords lock the account, even against the right one', () => {
  lock();
  assert.equal(checkPassword('availity', 'provider1', PASSWORD), 'locked');
});

test('the lock lifts once its time has passed', () => {
  lock();
  mock.timers.tick(LOCKOUT_MIN * MINUTE - 1);
  assert.equal(checkPassword('availity', 'provider1', PASSWORD), 'locked');
  mock.timers.tick(1);
  assert.equal(checkPassword('availity', 'provider1', PASSWORD), 'ok');
});
