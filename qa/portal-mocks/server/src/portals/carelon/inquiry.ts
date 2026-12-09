/** Carelon case status list and case detail pages. */
import { Status } from '../../core/constants.ts';
import { html } from '../../core/index.ts';
import type { Request, Response } from '../../types/index.ts';
import { authsOn, caseDetail, caseTable } from '../../views/index.ts';
import { PORTAL, frame, signedIn } from './layout.ts';

/** GET /Cases: case status list. */
export function casesPage(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (s)
    html(res, frame('Case Status', `<h1>Case Status</h1>${caseTable(authsOn(PORTAL), (a) => `/Cases/${a.ref}`)}`, s));
}

/** GET one case. */
export function caseDetailPage(req: Request, res: Response, ref: string) {
  const s = signedIn(req, res);
  if (!s) return;
  const a = authsOn(PORTAL).find((x) => x.ref === ref);
  html(res, frame(`Order ${ref}`, a ? caseDetail(a) : '<h1>Not found</h1>', s), a ? Status.OK : Status.NOT_FOUND);
}
