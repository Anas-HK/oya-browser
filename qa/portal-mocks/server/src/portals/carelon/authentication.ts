/** Carelon sign-in: username, password, verification method and code pages. */
import { MASKED_PHONE_SUFFIX, MAX_USERNAME } from '../../core/constants.ts';
import {
  attemptsLeft,
  bodyOf,
  pick,
  checkPassword,
  emailedOk,
  esc,
  html,
  maskEmail,
  redirect,
  requireAccount,
  sendCode,
  sessionOf,
  startSession,
  totpOk,
} from '../../core/index.ts';
import type { Request, Response } from '../../types/index.ts';
import { renderTemplate } from '../../views/template.ts';
import { PORTAL, VERSION, frame } from './layout.ts';

/** GET /: the username step ("User Confirmation" on the real portal). */
export function usernamePage(req: Request, res: Response, error = '') {
  const body = renderTemplate('carelon-username', { error, version: VERSION });
  html(res, frame('Sign in', body));
}

/** POST /: remembers the username and asks for the password (never says whether it exists). */
export async function usernamePost(req: Request, res: Response) {
  const body = await bodyOf(req);
  const username = (body.asPrimary$ctl00$txtLoginId ?? body.username ?? '').trim();
  if (!username || username.length > MAX_USERNAME) {
    usernamePage(req, res, 'Enter your username.');
    return;
  }
  startSession(res, PORTAL, { user: username.toLowerCase(), name: '' });
  redirect(res, '/Login/Password');
}

/** GET the password step. */
export function passwordPage(req: Request, res: Response, error = '') {
  const s = sessionOf(req, PORTAL);
  if (!s) return redirect(res, '/');
  html(
    res,
    frame(
      'Sign in',
      `<form class="panel card" method="post" action="/Login/Password"><h1>Enter your password</h1><p class="muted">Signing in as <strong>${esc(s.user)}</strong> &middot; <a href="/">Not you?</a></p>
<label for="txtPassword">Password</label><input id="txtPassword" name="password" type="password" autocomplete="current-password"><div class="err" role="alert">${esc(error)}</div>
<p><input type="submit" class="go" value="Sign In" style="width:auto"> <a class="btn plain" href="/">Back</a></p></form>`,
    ),
  );
}

/** POST the password: a lockout gets its own dialog, as the real site's hidden modals do. */
export async function passwordPost(req: Request, res: Response) {
  const s = sessionOf(req, PORTAL);
  if (!s) return redirect(res, '/');
  const result = checkPassword(PORTAL, s.user, pick(await bodyOf(req), 'password').password);
  if (result === 'locked')
    return html(
      res,
      frame(
        'Account locked',
        `<div class="modal" role="dialog"><div><h2>Account locked</h2><p>Your account has been locked. Please contact Customer Service to unlock it.</p><p><a class="btn plain" href="/">Close</a></p></div></div>`,
      ),
    );
  if (result === 'bad')
    return passwordPage(
      req,
      res,
      `Invalid username or password. ${attemptsLeft(PORTAL, s.user)} attempt(s) remaining.`,
    );
  s.name = requireAccount(PORTAL, s.user).name;
  s.stage = 'mfa';
  redirect(res, '/Login/Verify');
}

/** GET the verification method choice. */
export function methodPage(req: Request, res: Response) {
  const s = sessionOf(req, PORTAL);
  if (s?.stage !== 'mfa') return redirect(res, '/');
  const account = requireAccount(PORTAL, s.user);
  html(
    res,
    frame(
      'Verify your identity',
      `<form class="panel card" method="post" action="/Login/Verify"><h1>Verify your identity</h1><p>How would you like to receive your verification code?</p>
<fieldset><legend>Verification method</legend><label><input type="radio" name="method" value="totp" checked> Authenticator app</label><br><label><input type="radio" name="method" value="email"> Email a code to ${esc(maskEmail(account.email))}</label><br><label><input type="radio" name="method" value="sms"> Text message (MOCKED, ending ${account.phone.slice(-MASKED_PHONE_SUFFIX)})</label></fieldset>
<p><input type="submit" class="go" value="Continue" style="width:auto"></p></form>`,
    ),
  );
}

/** POST the method; an email one sends the code now. */
export async function methodPost(req: Request, res: Response) {
  const s = sessionOf(req, PORTAL);
  if (s?.stage !== 'mfa') return redirect(res, '/');
  const { method } = pick(await bodyOf(req), 'method');
  s.data.method = ['email', 'sms'].includes(method) ? method : 'totp';
  if (s.data.method !== 'totp')
    sendCode(PORTAL, requireAccount(PORTAL, s.user), 'ProviderPortal (mock)', s.data.method);
  redirect(res, '/Login/Code');
}

/** GET the code step. */
export function codePage(req: Request, res: Response, error = '') {
  const s = sessionOf(req, PORTAL);
  if (s?.stage !== 'mfa') return redirect(res, '/');
  const where =
    s.data.method === 'sms'
      ? 'We sent a code to your MOCKED phone. Open the local SMS inbox.'
      : s.data.method === 'email'
        ? `We emailed a verification code to ${esc(maskEmail(requireAccount(PORTAL, s.user).email))}.`
        : 'Open your authenticator app and enter the 6-digit code.';
  const resend =
    s.data.method !== 'totp'
      ? ' <input type="submit" name="resend" value="Resend code" class="plain" style="width:auto">'
      : '';
  html(
    res,
    frame(
      'Verification code',
      `<form class="panel card" method="post" action="/Login/Code"><h1>Enter verification code</h1><p>${where}</p>
<label for="otp">Verification code</label><input id="otp" name="otp" inputmode="numeric" maxlength="6"><div class="err" role="alert">${esc(error)}</div>
<p><input type="submit" class="go" value="Verify" style="width:auto">${resend}</p></form>`,
    ),
  );
}

/** POST the code. */
export async function codePost(req: Request, res: Response) {
  const s = sessionOf(req, PORTAL);
  if (s?.stage !== 'mfa') return redirect(res, '/');
  const body = pick(await bodyOf(req), 'otp', 'resend');
  const account = requireAccount(PORTAL, s.user);
  if (body.resend)
    return (
      sendCode(PORTAL, account, 'ProviderPortal (mock)', s.data.method),
      codePage(req, res, 'A new code was sent.')
    );
  const ok = s.data.method !== 'totp' ? emailedOk(PORTAL, account, body.otp) : totpOk(account.totp, body.otp);
  if (!ok) return codePage(req, res, 'The verification code is invalid or expired.');
  s.stage = 'in';
  redirect(res, s.data.order ? '/Order/Questions' : '/Home');
}
