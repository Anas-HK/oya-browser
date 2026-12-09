/** core: state responsibilities. */
import type { Authorization, Fields, Message, Session } from '../types/index.ts';

export const sessions = new Map<string, Session>();
// sid -> { portal, user, stage, expires, data }
export const fails = new Map<string, number>();
// `${portal}|${user}` -> count
export const codes = new Map<string, { code: string; at: number }>();
// `${portal}|${user}` -> { code, at }
export const outbox: Message[] = [];
// { to, subject, body, at }
/** Single-use SSO tokens from Availity's hand-off to a vendor: token -> the case so far. */
export const handoffs = new Map<string, Fields>();
/** Requests submitted since the last reset, on every portal, newest last. */
export const submitted: Authorization[] = [];
/** Forget every session, lockout, code and submitted request: POST /mock/reset between test runs. */
export function resetAll() {
  for (const m of [sessions, fails, codes, handoffs]) m.clear();
  submitted.length = 0;
  outbox.length = 0;
}
