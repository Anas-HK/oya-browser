/** Fixture accounts: lookup, password checks and lockout counting. */
import { ACCOUNTS, PASSWORD } from '../fixtures/index.ts';
import type { Account, Portal } from '../types/index.ts';
import { HOSTED, LOCKOUT_MIN, MAX_FAILS } from './config.ts';
import { fails, lockedAt } from './state.ts';
/** Milliseconds in a minute. */
const MS_PER_MINUTE = 60_000;
/** The account with this user id on this portal, or undefined. */
export const accountOf = (portal: Portal, user: string) =>
  ACCOUNTS[portal].find((a) => a.user === (user || '').trim().toLowerCase());
/**
 * Checks a password, counting failures toward the lockout.
 * @returns {'ok'|'bad'|'locked'}
 */
export function checkPassword(portal: Portal, user: string, password: string) {
  // Hosted, the password is a secret and a code follows it, so a lockout only lets strangers lock the demo.
  if (HOSTED) return accountOf(portal, user) && password === PASSWORD ? 'ok' : 'bad';
  const key = `${portal}|${(user || '').trim().toLowerCase()}`;
  expireLockout(key);
  if ((fails.get(key) || 0) >= MAX_FAILS) return 'locked';
  if (accountOf(portal, user) && password === PASSWORD) return (fails.delete(key), 'ok');
  return countFailure(key);
}
/** Counts a wrong password, locking the account at the limit. */
function countFailure(key: string) {
  fails.set(key, (fails.get(key) || 0) + 1);
  if ((fails.get(key) || 0) < MAX_FAILS) return 'bad';
  lockedAt.set(key, Date.now());
  return 'locked';
}
/** Unlocks an account whose lockout has run its time. */
function expireLockout(key: string) {
  if (Date.now() - (lockedAt.get(key) ?? Infinity) < LOCKOUT_MIN * MS_PER_MINUTE) return;
  if (lockedAt.delete(key)) fails.delete(key);
}
/** Failed attempts left before the lockout. */
export const attemptsLeft = (portal: Portal, user: string) =>
  MAX_FAILS - (fails.get(`${portal}|${(user || '').trim().toLowerCase()}`) || 0);
/** "d***@mock.test", the way portals show where a code went. */
export const maskEmail = (email: string) => email.replace(/^(.)[^@]*/, '$1***');
/** Sessions may only refer to fixture accounts that exist. */
export function requireAccount(portal: Portal, user: string): Account {
  const account = accountOf(portal, user);
  if (!account) throw new Error('Unknown fixture account');
  return account;
}
