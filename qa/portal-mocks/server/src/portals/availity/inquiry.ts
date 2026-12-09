/** Availity authorization inquiry list and detail pages. */
import { Status } from '../../core/constants.ts';
import { esc, html, page } from '../../core/index.ts';
import type { Request, Response } from '../../types/index.ts';
import { authsOn, caseDetail, caseTable } from '../../views/index.ts';
import { CSS, PORTAL, header, signedIn } from './layout.ts';

/** GET Auth/Referral Inquiry: search by member ID or reference number. */
export function inquiry(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (!s) return;
  const q = new URL(req.url || '/', 'http://x').searchParams;
  const member = (q.get('memberId') || '').trim();
  const ref = (q.get('ref') || '').trim();
  const list =
    member || ref
      ? authsOn(PORTAL).filter((a) => (!member || a.member === member) && (!ref || a.ref === ref))
      : authsOn(PORTAL);
  html(
    res,
    page(
      'Auth/Referral Inquiry',
      CSS,
      `${header(s)}<div class="wrap"><h1>Auth/Referral Inquiry</h1>
<form class="card"><div class="row"><div><label for="memberId">Member ID</label><input id="memberId" name="memberId" value="${esc(member)}"></div>
<div><label for="ref">Reference number</label><input id="ref" name="ref" value="${esc(ref)}"></div></div><p><button class="pri">Search</button></p></form>
${caseTable(list, (a) => `/public/apps/authorizations/inquiry/${a.ref}`)}</div>`,
    ),
  );
}

/** GET one request's detail page. */
export function inquiryDetail(req: Request, res: Response, ref: string) {
  const s = signedIn(req, res);
  if (!s) return;
  const a = authsOn(PORTAL).find((x) => x.ref === ref);
  html(
    res,
    page(
      `Request ${ref}`,
      CSS,
      `${header(s)}<div class="wrap">${a ? caseDetail(a) : '<h1>Not found</h1>'}<p><a href="/public/apps/authorizations/inquiry">Back to inquiry</a></p></div>`,
    ),
    a ? Status.OK : Status.NOT_FOUND,
  );
}
