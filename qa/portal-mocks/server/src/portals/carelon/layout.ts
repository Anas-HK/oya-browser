/** Carelon page frame, styles, signed-in guard and inactivity warning. */
import { TIMEOUT_WARNING_SECONDS, esc, page, redirect, sessionOf } from '../../core/index.ts';
import type { Portal, Request, Response, Session } from '../../types/index.ts';

/** Convert seconds to milliseconds. */
const SECOND_MS = 1000;

/** This portal's name in sessions, cookies and the request ledger. */
export const PORTAL = 'carelon' satisfies Portal;

/** A build version shown under the sign-in card, the way the real portal does. */
export const VERSION = '26.09.18.25';

/** Carelon's page styles. */
export const CSS = `header{background:#1a3a6b;color:#fff;padding:12px 20px;display:flex;justify-content:space-between}header a{color:#fff}
.brand{font-weight:700}.go{background:#2f7d32;color:#fff;border-radius:20px;padding:9px 26px}.plain{background:#fff;border-color:#1a3a6b;color:#1a3a6b;border-radius:20px;padding:9px 22px}
.wordmark{text-align:center;font-size:30px;font-weight:800;color:#4b2e83;margin:20px 0}.wordmark small{font-size:13px;color:#b42318;font-weight:700;vertical-align:super}
.banner{max-width:900px;margin:16px auto 0;border:1px solid #d92d20;background:#fff5f5;color:#7a271a;border-radius:6px;padding:10px 14px;font-size:13px}
.panel h1{color:#0b6fb8;font-weight:600}.panel .cap{font-size:12px;font-weight:700;letter-spacing:.04em;color:#475467}.panel .row2{display:flex;justify-content:space-between;align-items:center;margin-top:24px}
.verline{max-width:440px;margin:8px auto;display:flex;justify-content:space-between;color:#667085;font-size:12px}
.menu a{display:block;background:#fff;border:1px solid #d8dde6;border-left:4px solid #2f7d32;padding:14px;margin:10px 0;color:#1a3a6b;font-weight:600;text-decoration:none}
fieldset{border:1px solid #d8dde6;border-radius:6px;margin:12px 0;padding:10px 14px}legend{font-weight:600}fieldset label{display:inline;font-weight:400;margin-right:18px}fieldset input{width:auto}`;

/** The page frame; signed-in pages get the header and the timeout warning. */
export function frame(title: string, body: string, s?: Session) {
  if (!s) return page(`MOCKED ProviderPortal - ${title}`, CSS, `<div class="wrap carelon-login">${body}</div>`);
  const warn = `<div class="modal hidden" id="timeout" role="dialog" aria-label="Session timeout"><div><h2>Session timeout</h2><p>Your session will expire in 2 minutes due to inactivity.</p>
<p><input type="button" class="go" id="btnResetTimeout" name="Reset" value="Reset" style="width:auto" onclick="fetch('/keepalive').then(()=>timeout.classList.add('hidden'))"></p></div></div>`;
  return page(
    `MOCKED ProviderPortal - ${title}`,
    CSS,
    `<header><span class="brand">ProviderPortal <small>[MOCKED]</small></span><span>${esc(s.name)} &middot; <a href="/Home">Home</a> &middot; <a href="/logout">Sign out</a></span></header>
<div class="wrap">${body}</div>${warn}`,
    `setTimeout(()=>timeout.classList.remove('hidden'), ${TIMEOUT_WARNING_SECONDS * SECOND_MS});`,
  );
}

/** The signed-in session, or a redirect to sign in. */
export function signedIn(req: Request, res: Response) {
  const s = sessionOf(req, PORTAL);
  if (s?.stage === 'in') return s;
  redirect(res, '/');
  return null;
}
