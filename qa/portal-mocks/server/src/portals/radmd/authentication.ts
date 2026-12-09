/** RadMD sign-in: Login.aspx and the emailed-code Verify.aspx. */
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
} from '../../core/index.ts';
import type { Request, Response } from '../../types/index.ts';
import { frame, PORTAL } from './layout.ts';
import { RADMD_PATHS } from './views.ts';

/** GET Login.aspx, the username/password form with its own tracking search. */
export function loginPage(req: Request, res: Response, error = '') {
  html(
    res,
    frame(
      'Login',
      `<div class="radmd-login"><h1>Welcome to RadMD.com</h1><p>Please enter your Username and Password to login:</p><div class="login-columns">
<form class="login" method="post" action="/RadMD/Common/Login.aspx"><table><tr><td><label for="UserIdTextBox">Username:</label></td><td><input id="UserIdTextBox" name="UserIdTextBox" autocomplete="username"></td></tr><tr><td><label for="PasswordTextBox">Password:</label></td><td><input id="PasswordTextBox" name="PasswordTextBox" type="password" autocomplete="current-password"></td></tr></table><div class="err" role="alert">${esc(error)}</div><p style="text-align:right"><input type="submit" id="SubmitButton" name="SubmitButton" class="b" value="Login" style="width:auto"></p></form>
<form class="tracking" action="/RadMD/Common/Track.aspx"><label for="TrackingNumberTextBox">Tracking Number:</label><input id="TrackingNumberTextBox" name="TrackingNumberTextBox"><p><input type="submit" id="SearchButton" name="SearchButton" class="l" value="Search" style="width:auto"></p></form></div>
<div class="login-help"><p>Forgot your password? <a href="/mock/help">Request a new password.</a></p><p>Need an account or your account has expired? <a href="/mock/help">Request a new account.</a></p><p>Questions? Comments? Need more help? <a href="/mock/help">Contact mock support.</a></p></div></div>`,
    ),
  );
}

/** POST Login.aspx: checks the password and emails the verification code. */
export async function loginPost(req: Request, res: Response) {
  const { UserIdTextBox: user, PasswordTextBox: password } = pick(
    await bodyOf(req),
    'UserIdTextBox',
    'PasswordTextBox',
  );
  const result = checkPassword(PORTAL, user, password);
  if (result === 'locked') {
    loginPage(req, res, 'Your account has been locked. Please call RadMD support to reset it.');
    return;
  }
  if (result === 'bad') {
    loginPage(req, res, `Invalid username or password. ${attemptsLeft(PORTAL, user)} attempt(s) remaining.`);
    return;
  }
  const account = requireAccount(PORTAL, user);
  startSession(res, PORTAL, { user: account.user, name: account.name, stage: 'mfa' });
  sendCode(PORTAL, account, 'RadMD (mock)');
  redirect(res, '/RadMD/Common/Verify.aspx');
}

/** GET Verify.aspx, the emailed-code step. */
export function verifyPage(req: Request, res: Response, note = '') {
  const s = sessionOf(req, PORTAL);
  if (s?.stage !== 'mfa') return redirect(res, '/RadMD/Common/Login.aspx');
  const email = s.data.method === 'sms' ? 'MOCKED SMS inbox' : maskEmail(requireAccount(PORTAL, s.user).email);
  html(
    res,
    frame(
      'Verification',
      `<form class="login card" method="post" action="/RadMD/Common/Verify.aspx"><h1>Multi-Factor Authentication</h1>
<p>A verification code has been sent to the email address on file (${esc(email)}). Enter the code below. The code expires in 10 minutes.</p>
<label for="VerificationCode">Verification Code</label><input id="VerificationCode" name="VerificationCode" maxlength="6"><div class="err" role="alert">${esc(note)}</div>
<p><input type="submit" class="b" name="Submit" value="Submit" style="width:auto"> <input type="submit" class="l" name="Resend" value="Resend Code" style="width:auto"> <input type="submit" class="l" name="Sms" value="Send mock SMS" style="width:auto"></p></form>`,
    ),
  );
}

/** POST Verify.aspx: Resend, or check the code. */
export async function verifyPost(req: Request, res: Response) {
  const s = sessionOf(req, PORTAL);
  if (s?.stage !== 'mfa') return redirect(res, '/RadMD/Common/Login.aspx');
  const body = pick(await bodyOf(req), 'Sms', 'Resend', 'VerificationCode');
  const account = requireAccount(PORTAL, s.user);
  if (body.Sms) s.data.method = 'sms';
  if (body.Resend || body.Sms)
    return (
      sendCode(PORTAL, account, 'RadMD (mock)', s.data.method || 'email'),
      verifyPage(req, res, 'A new code has been sent.')
    );
  if (!emailedOk(PORTAL, account, body.VerificationCode))
    return verifyPage(req, res, 'The verification code is not valid.');
  s.stage = 'in';
  redirect(res, RADMD_PATHS.menu);
}
