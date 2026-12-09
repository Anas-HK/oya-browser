/** portals availity: home responsibilities. */
import { bodyOf, esc, html, json, page, sessionOf } from '../../core/index.ts';
import { ORGS } from '../../fixtures/index.ts';
import type { Request, Response } from '../../types/index.ts';
import { renderTemplate } from '../../views/template.ts';
import { authorizationLanding } from './catalog.ts';
import { CSS, P, header, signedIn } from './layout.ts';

/** GET home: organization picker, a notice to dismiss the first time, and the tiles. */
export function home(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (!s) return;
  const notice = s.data.seenNotice
    ? ''
    : `<div class="modal" id="notice" role="dialog" aria-label="Important update"><div><h2>Important update</h2>
<p>Scheduled maintenance this Sunday 1:00 to 5:00 AM ET. Some payer transactions may be unavailable.</p><p><button class="pri" onclick="notice.remove()">Close</button></p></div></div>`;
  s.data.seenNotice = true;
  const orgs = ORGS.map((o) => `<option ${s.data.org === o ? 'selected' : ''}>${esc(o)}</option>`).join('');
  html(
    res,
    page(
      'MOCKED Availity Essentials - Home',
      CSS,
      renderTemplate('portals-availity-home-home', {
        header: header(s),
        orgs: orgs,
        esc: esc((s.name || '').split(' ')[0]),
        notice: notice,
      }),
    ),
  );
}

/** POST /api/org: remembers the chosen organization. */
export async function apiOrg(req: Request, res: Response) {
  const s = sessionOf(req, P);
  if (s) s.data.org = (await bodyOf(req)).org;
  json(res, { ok: !!s });
}

/** GET Authorizations & Referrals. */
export function authHome(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (!s) return;
  html(res, page('Authorizations & Referrals', CSS, `${header(s)}${authorizationLanding()}`));
}
