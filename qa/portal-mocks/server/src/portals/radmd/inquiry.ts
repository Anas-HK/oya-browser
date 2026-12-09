/** RadMD request tracking: public lookup and signed-in search. */
import { Status } from '../../core/constants.ts';
import { esc, html } from '../../core/index.ts';
import type { Request, Response } from '../../types/index.ts';
import { authsOn, caseDetail, caseTable } from '../../views/index.ts';
import { frame, PORTAL, signedIn } from './layout.ts';

/** GET Track.aspx: the list, or one request with ?id=. */
export function trackPage(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (!s) return;
  const id = new URL(req.url || '/', 'http://x').searchParams.get('id');
  const a = id && authsOn(PORTAL).find((x) => x.ref === id);
  if (id)
    return html(
      res,
      frame(`Request ${id}`, a ? caseDetail(a) : '<h1>Not found</h1>', s),
      a ? Status.OK : Status.NOT_FOUND,
    );
  html(
    res,
    frame(
      'Track',
      `<h1>Track an Authorization Request</h1>${caseTable(authsOn(PORTAL), (x) => `/RadMD/Track.aspx?id=${x.ref}`)}`,
      s,
    ),
  );
}

/** GET the public tracking-number check: status and dates only, no clinical detail. */
export function publicTrack(req: Request, res: Response) {
  const id = (
    new URL(req.url || '/', 'http://x').searchParams.get('trackingID') ||
    new URL(req.url || '/', 'http://x').searchParams.get('TrackingNumberTextBox') ||
    ''
  ).trim();
  const a = authsOn(PORTAL).find((x) => x.ref.toLowerCase() === id.toLowerCase());
  const body = a
    ? `<table><tr><th>Tracking number</th><td>${esc(a.ref)}</td></tr><tr><th>Status</th><td>${esc(a.status)}</td></tr><tr><th>Dates</th><td>${esc(a.from)} - ${esc(a.to)}</td></tr></table>`
    : '<p class="err">No request found with that tracking number.</p>';
  html(res, frame('Status', `<h1>Authorization status</h1>${body}<p><a href="/">Back</a></p>`));
}
