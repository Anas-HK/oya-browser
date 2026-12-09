/** In-memory state shared by the three portals. Forgotten on restart or `POST /mock/reset`. */
import type { Authorization, Fields, Message, Session } from '../types/index.ts';

/** Signed-in sessions by session id (the cookie value). */
export const sessions = new Map<string, Session>();
/** Failed password attempts by `portal|user`. */
export const fails = new Map<string, number>();
/** When each locked account locked, so the lockout can expire. */
export const lockedAt = new Map<string, number>();
/** The last verification code sent to each `portal|user`, and when. */
export const codes = new Map<string, { code: string; at: number }>();
/** Every verification email and text sent, oldest first. */
export const outbox: Message[] = [];
/** Single-use SSO tokens from Availity's hand-off to a vendor: token -> the case so far. */
export const handoffs = new Map<string, Fields>();
/** Requests submitted since the last reset, on every portal, newest last. */
export const submitted: Authorization[] = [];
/** Forget every session, lockout, code and submitted request: POST /mock/reset between test runs. */
export function resetAll() {
  for (const m of [sessions, fails, lockedAt, codes, handoffs]) m.clear();
  submitted.length = 0;
  outbox.length = 0;
}
