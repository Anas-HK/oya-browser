/** portals availity: authentication responsibilities. */
import { MASKED_PHONE_SUFFIX } from '../../core/constants.ts';
import {
  attemptsLeft,
  bodyOf,
  checkPassword,
  cookies,
  emailedOk,
  html,
  json,
  maskEmail,
  page,
  requireAccount,
  sendCode,
  sessionOf,
  startSession,
  totpOk,
} from '../../core/index.ts';
import type { Request, Response } from '../../types/index.ts';
import { renderTemplate } from '../../views/template.ts';
import { LOGIN_JS } from './client.ts';
import { CSS, HOME, P } from './layout.ts';

/** The sign-in SPA: its routes are hash fragments, drawn by the script below. */
export function loginApp(req: Request, res: Response) {
  const body = renderTemplate('portals-availity-authentication-loginApp', {});
  html(res, page('MOCKED Availity Essentials - Sign In', CSS, body, LOGIN_JS));
}

/** POST /api/login: the password step. */
export async function apiLogin(req: Request, res: Response) {
  const { userId, password } = await bodyOf(req);
  const result = checkPassword(P, userId, password);
  if (result === 'locked')
    return json(res, {
      error: 'Your account has been locked after too many failed attempts. Contact your administrator.',
    });
  if (result === 'bad')
    return json(res, {
      error: `The user ID or password you entered is incorrect. ${attemptsLeft(P, userId)} attempt(s) remaining.`,
    });
  const account = requireAccount(P, userId);
  const s = startSession(res, P, { user: account.user, name: account.name });
  if (cookies(req).mock_availity_trust === account.user) return ((s.stage = 'in'), json(res, { next: HOME }));
  s.stage = 'mfa';
  const methods = [
    account.totp && { id: 'totp', label: 'Authenticator app' },
    { id: 'email', label: `Email (${maskEmail(account.email)})` },
    { id: 'sms', label: `Text message (MOCKED, ending ${account.phone.slice(-MASKED_PHONE_SUFFIX)})` },
  ].filter(Boolean);
  json(res, { next: '#/2sv', state: { methods } });
}

/** POST /api/2sv/choose: picks the factor, emailing a code when that is the one. */
export async function apiChoose(req: Request, res: Response) {
  const s = sessionOf(req, P);
  if (s?.stage !== 'mfa')
    return json(res, { error: 'Your session has expired. Please sign in again.', next: '#/login' });
  const { method } = await bodyOf(req);
  s.data.method = ['email', 'sms'].includes(method) ? method : 'totp';
  const account = requireAccount(P, s.user);
  if (s.data.method !== 'totp') sendCode(P, account, 'Availity (mock)', s.data.method);
  const hint =
    s.data.method === 'sms'
      ? 'We sent a code to your MOCKED phone. Open the local SMS inbox.'
      : s.data.method === 'email'
        ? `We sent a 6-digit code to ${maskEmail(account.email)}.`
        : 'Enter the 6-digit code from your authenticator app.';
  json(res, { next: '#/code', state: { hint } });
}

/** POST /api/2sv/verify: checks the code and finishes signing in. */
export async function apiVerify(req: Request, res: Response) {
  const s = sessionOf(req, P);
  if (s?.stage !== 'mfa') return json(res, { error: 'Your session has expired. Please sign in again.' });
  const { code, trust } = await bodyOf(req);
  const account = requireAccount(P, s.user);
  const ok = s.data.method !== 'totp' ? emailedOk(P, account, code) : totpOk(account.totp, code);
  if (!ok) return json(res, { error: 'The code you entered is incorrect or has expired.' });
  s.stage = 'in';
  if (trust) res.setHeader('Set-Cookie', `mock_availity_trust=${account.user}; Path=/; Max-Age=2592000; SameSite=Lax`);
  json(res, { next: HOME });
}
