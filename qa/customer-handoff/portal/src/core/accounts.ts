/** core: accounts responsibilities. */
import { ACCOUNTS, PASSWORD } from '../fixtures/index.ts';
import type { Account, Portal } from '../types/index.ts';
import { MAX_FAILS } from './config.ts';
import { fails } from './state.ts';
/** The account with this user id on this portal, or undefined. */
export const accountOf = (portal: Portal, user: string) =>
  ACCOUNTS[portal].find(
    (a) =>
      a.user ===
      String(user || '')
        .trim()
        .toLowerCase(),
  );
/**
 * Checks a password, counting failures toward the lockout.
 * @returns {'ok'|'bad'|'locked'}
 */
export function checkPassword(portal: Portal, user: string, password: string) {
  const key = `${portal}|${String(user || '')
    .trim()
    .toLowerCase()}`;
  if ((fails.get(key) || 0) >= MAX_FAILS) return 'locked';
  if (accountOf(portal, user) && password === PASSWORD) return (fails.delete(key), 'ok');
  fails.set(key, (fails.get(key) || 0) + 1);
  return (fails.get(key) || 0) >= MAX_FAILS ? 'locked' : 'bad';
}
/** Failed attempts left before the lockout. */
export const attemptsLeft = (portal: Portal, user: string) =>
  MAX_FAILS -
  (fails.get(
    `${portal}|${String(user || '')
      .trim()
      .toLowerCase()}`,
  ) || 0);
/** "d***@mock.test", the way portals show where a code went. */
export const maskEmail = (email: string) => email.replace(/^(.)[^@]*/, '$1***');
/** Sessions may only refer to fixture accounts that exist. */
export function requireAccount(portal: Portal, user: string): Account {
  const account = accountOf(portal, user);
  if (!account) throw new Error('Unknown fixture account');
  return account;
}
