/** Availity paths, styles, header and signed-in guard. */
import { redirect, sessionOf } from '../../core/index.ts';
import type { Portal, Request, Response } from '../../types/index.ts';
import { availityHeader } from './views.ts';

/** This portal's name in sessions, cookies and the request ledger. */
export const PORTAL = 'availity' satisfies Portal;

/** Path of the sign-in single-page app, as on the real site. */
export const SPA = '/static/public/onb/onboarding-ui-apps/availity-fr-ui/';

/** Path of the signed-in home page. */
export const HOME = '/public/apps/home/';

/** Availity's page styles. */
export const CSS = `header{background:#0b3b60;color:#fff;padding:10px 20px;display:flex;justify-content:space-between;align-items:center}header a{color:#fff}
.brand{font-weight:700;font-size:18px}.pri{background:#0b6fb8;color:#fff;width:100%;max-width:none;text-align:center}.sec{background:#fff;border-color:#0b6fb8;color:#0b6fb8}
.tiles{display:flex;gap:16px;flex-wrap:wrap}.tiles a{flex:1;min-width:200px;background:#fff;border:1px solid #d8dde6;border-radius:6px;padding:18px;color:#0b3b60;text-decoration:none;font-weight:600}
.steps{display:flex;gap:8px;margin:12px 0}.steps span{padding:4px 10px;border-radius:12px;background:#e4e8ef;font-size:12px}.steps span.on{background:#0b6fb8;color:#fff}
/* Two-column sign-in, matching the real layout without its logo or stylesheet. */
.loginwrap{display:grid;grid-template-columns:1fr 1fr;gap:40px;max-width:1040px;margin:0 auto;padding:24px 16px}
.left{max-width:440px;justify-self:end;width:100%}.help{background:#e7f1fb;border-radius:6px;padding:10px 14px;font-size:13px;margin-bottom:24px}
.wordmark{font-size:30px;font-weight:800;color:#0b3b60;text-align:center;margin:24px 0}.wordmark small{font-size:13px;color:#b42318;font-weight:700;vertical-align:super}
#app{max-width:440px}.forgot{display:flex;justify-content:space-between;margin-top:8px}.forgot a{color:#0b6fb8;font-weight:600;text-decoration:none}
.note{background:#e7f1fb;border-radius:6px;padding:10px 14px;font-size:13px;margin-top:16px}
.right h1{color:#1d2433;margin:24px 0 4px}.right h2{color:#1d2433;font-size:22px;margin:0 0 20px}.right ul{list-style:none;padding:0}.right li{margin:12px 0;padding-left:28px;position:relative}
.right li::before{content:'\\2713';position:absolute;left:0;top:0;width:18px;height:18px;background:#e36c0a;color:#fff;border-radius:50%;font-size:12px;text-align:center;line-height:18px}
.right .create{border:1px solid #9aa4b2;background:#fff;color:#1d2433;font-weight:700;width:100%;max-width:420px;padding:12px;text-align:center;margin-top:16px}
@media(max-width:760px){.loginwrap{grid-template-columns:1fr}.left{justify-self:stretch}}`;

/** The header every signed-in page shows. */
export const header = availityHeader;

/** The signed-in session, or a redirect to the login (what a timed-out portal does). */
export function signedIn(req: Request, res: Response) {
  const s = sessionOf(req, PORTAL);
  if (s?.stage === 'in') return s;
  redirect(res, '/availity/web/public.elegant.login');
  return null;
}
