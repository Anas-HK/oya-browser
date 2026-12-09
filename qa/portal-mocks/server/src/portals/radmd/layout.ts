/** RadMD page frame, styles and signed-in guard. */
import { page, redirect, sessionOf } from '../../core/index.ts';
import type { Portal, Request, Response, Session } from '../../types/index.ts';
import { radmdHeader } from './views.ts';

/** This portal's name in sessions, cookies and the request ledger. */
export const PORTAL = 'radmd' satisfies Portal;

/** RadMD's page styles. */
export const CSS = `body{background:#c9c9c9}
.sheet{max-width:1000px;margin:0 auto;background:#fff;min-height:90vh;border-left:4px solid #c9c9c9;border-right:4px solid #c9c9c9}
.rule{height:5px;background:#5c9a1b}.masthead{padding:14px 24px}.wordmark{font-size:34px;font-weight:800;color:#0a1a3a;letter-spacing:-.5px}.wordmark small{font-size:13px;color:#b42318;font-weight:700;vertical-align:super}
header{background:#00558c;color:#fff;padding:12px 20px;display:flex;justify-content:space-between}header a{color:#fff}.brand{font-weight:700}
.b{background:#3a4a5a;color:#fff}.l{background:#fff;border-color:#00558c;color:#00558c}h1{color:#00558c}
.login{max-width:520px;margin:20px 0}.login td{border:0;padding:6px}.login td:first-child{text-align:right;font-weight:600;width:130px}
nav.menu a{display:inline-block;margin:0 8px 8px 0;background:#fff;border:1px solid #c5d3e0;padding:10px 14px;color:#00558c;text-decoration:none;font-weight:600}
fieldset{border:1px solid #c5d3e0;margin:10px 0;padding:8px 12px}fieldset label{display:inline;font-weight:400;margin-right:14px}fieldset input{width:auto}`;

/**
 * The page frame uses the observed Evolent header with a fixture account menu.
 */
export function frame(title: string, body: string, s?: Session, script = '') {
  const head = s
    ? radmdHeader(s.user)
    : '<div class="masthead"><span class="wordmark"><img src="/mock/assets/evolent.png" alt="Evolent"></span></div><div class="rule"></div>';
  const shell = `<div class="sheet ${s ? 'radmd-signed' : ''}">${head}<div class="wrap">${body}</div><div class="rule"></div><div class="masthead muted" style="font-size:12px">© 1998-2026 Evolent (mock). All rights reserved.</div></div>`;
  return page(`MOCKED RadMD - ${title}`, CSS, shell, script);
}

/** The signed-in session, or a redirect to Login.aspx. */
export function signedIn(req: Request, res: Response) {
  const s = sessionOf(req, PORTAL);
  if (s?.stage === 'in') return s;
  redirect(res, '/RadMD/Common/Login.aspx');
  return null;
}
