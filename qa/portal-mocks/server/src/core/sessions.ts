/** Cookie sessions, one per portal, that expire after a period of inactivity. */
import { randomBytes } from 'node:crypto';
import type { Portal, Request, Response, Session } from '../types/index.ts';
import { SESSION_MIN } from './config.ts';
import { MAX_SESSIONS, SESSION_TOKEN_BYTES } from './constants.ts';
import { cookies } from './http.ts';
import { trainingSession } from './training.ts';
import { sessions } from './state.ts';

/** Convert configured minutes to expiry timestamps. */
const MINUTE_MS = 60000;
/** The session a request carries for this portal, extended on use; null when none or expired. */
export function sessionOf(req: Request, portal: Portal) {
  const trial = trainingSession();
  if (trial) return trial.portal === portal ? trial : null;
  const sid = cookies(req)[`mock_${portal}`];
  const s = sid && sessions.get(sid);
  if (!s || s.portal !== portal) return null;
  if (s.expires < Date.now()) return (sessions.delete(sid), null);
  s.expires = Date.now() + SESSION_MIN * MINUTE_MS;
  return s;
}
/** Starts a session and sets its cookie on the response. */
export function startSession(res: Response, portal: Portal, fields: Partial<Session> & Pick<Session, 'user'>) {
  const sid = randomBytes(SESSION_TOKEN_BYTES).toString('hex');
  const s: Session = { portal, stage: 'password', data: {}, ...fields, expires: Date.now() + SESSION_MIN * MINUTE_MS };
  sessions.set(sid, s);
  if (sessions.size > MAX_SESSIONS) sweep();
  res.setHeader('Set-Cookie', `mock_${portal}=${sid}; Path=/; HttpOnly; SameSite=Lax`);
  return s;
}
/** Ends the request's session. */
export function endSession(req: Request, res: Response, portal: Portal) {
  const sid = cookies(req)[`mock_${portal}`];
  if (sid) sessions.delete(sid);
  res.setHeader('Set-Cookie', `mock_${portal}=; Path=/; Max-Age=0`);
}
/**
 * Drops expired sessions, then the oldest while still over the cap: sessions otherwise leave only when read,
 * so anonymous sign-in starts would pile up. ponytail: a full scan, but only once the cap is reached.
 */
function sweep() {
  const now = Date.now();
  for (const [sid, s] of sessions) if (s.expires < now) sessions.delete(sid);
  for (const sid of sessions.keys()) if (sessions.size > MAX_SESSIONS) sessions.delete(sid);
}
