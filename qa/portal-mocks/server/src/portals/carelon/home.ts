/** Carelon home menu, and the single sign-on hand-off from Availity. */
import { Status } from '../../core/constants.ts';
import { esc, handoffs, html, pick, redirect, startSession } from '../../core/index.ts';
import type { Request, Response } from '../../types/index.ts';
import { PORTAL, frame, signedIn } from './layout.ts';

/** GET /Home: the signed-in menu. */
export function homePage(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (s)
    html(
      res,
      frame(
        'Home',
        `<h1>Welcome, ${esc((s.name || '').split(' ')[0])}</h1><div class="menu"><a href="/Order/New">Request an Order</a><a href="/Cases">Case Status / Order Search</a></div>`,
        s,
      ),
    );
}

/**
 * GET /sso?token=: the Availity hand-off. A good token signs the user in with the
 * case already filled in; a used or unknown one is the error page the harness
 * is told to stop on.
 */
export function sso(req: Request, res: Response) {
  const token = new URL(req.url || '/', 'http://x').searchParams.get('token');
  const found = handoffs.get(token || '');
  handoffs.delete(token || '');
  if (!found)
    return html(
      res,
      frame(
        'Error',
        '<h1>Single sign-on error</h1><p class="err">This link has expired or was already used. Start the request again from Availity.</p>',
      ),
      Status.FORBIDDEN,
    );
  const handoff = pick(found, 'member', 'payer', 'cpt', 'icd', 'provider', 'facility', 'serviceDate', 'ref');
  const s = startSession(res, PORTAL, { user: 'sso', name: 'Availity SSO user', stage: 'in' });
  s.data.order = {
    member: handoff.member,
    payer: handoff.payer,
    provider: handoff.provider,
    facility: handoff.facility,
    cpt: handoff.cpt,
    icd: handoff.icd,
    serviceDate: handoff.serviceDate,
    ref: handoff.ref,
    via: 'Availity',
  };
  redirect(res, '/Order/Questions');
}
