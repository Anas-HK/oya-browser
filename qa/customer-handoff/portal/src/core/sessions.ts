/** core: sessions responsibilities. */
import { randomBytes } from 'node:crypto';
import type { Portal, Request, Response, Session } from '../types/index.ts';
import { SESSION_MIN } from './config.ts';
import { MINUTE_MS, SESSION_TOKEN_BYTES } from './constants.ts';
import { cookies } from './http.ts';
import { sessions } from './state.ts';
/** The session a request carries for this portal, extended on use; null when none or expired. */
export function sessionOf(req: Request, portal: Portal) {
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
  res.setHeader('Set-Cookie', `mock_${portal}=${sid}; Path=/; HttpOnly; SameSite=Lax`);
  return s;
}
/** Ends the request's session. */
export function endSession(req: Request, res: Response, portal: Portal) {
  sessions.delete(cookies(req)[`mock_${portal}`]);
  res.setHeader('Set-Cookie', `mock_${portal}=; Path=/; Max-Age=0`);
}
