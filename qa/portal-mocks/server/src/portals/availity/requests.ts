/** Availity authorization request wizard and its JSON endpoints. */
import { randomBytes } from 'node:crypto';
import {
  bodyOf,
  esc,
  handoffs,
  html,
  json,
  origin,
  page,
  pick,
  sessionOf,
  trainingSession,
  caseRecords,
  saveCase,
} from '../../core/index.ts';
import { ORGS, PAYERS, PROVIDERS } from '../../fixtures/index.ts';
import type { Fields, Portal, Request, Response } from '../../types/index.ts';
import { authsOn, findMembers, normDate } from '../../views/index.ts';
import { markup, renderTemplate } from '../../views/template.ts';
import { WIZARD_JS } from './scripts.ts';
import { CSS, header, PORTAL, signedIn } from './layout.ts';

/** First reference number handed out after a reset. */
const REFERENCE_BASE = 4600;

/** Width of the zero-padded reference number. */
const REFERENCE_DIGITS = 6;

/** Random bytes in a one-time hand-off token. */
const SSO_TOKEN_BYTES = 12;

/** GET the Authorization Request wizard. Its steps are drawn by the script below. */
export function requestPage(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (!s) return;
  const payers = PAYERS.map((p) => `<option>${esc(p.name)}</option>`).join('');
  const orgs = ORGS.map((o) => `<option ${s.data.org === o ? 'selected' : ''}>${esc(o)}</option>`).join('');
  html(
    res,
    page(
      'Authorization Request',
      CSS,
      renderTemplate('availity-request', {
        header: markup(header(s)),
        steps: markup(
          ['Payer', 'Patient', 'Provider & Service', 'Codes', 'Contact', 'Review']
            .map((t, i) => `<span data-step="${i}">${i + 1}. ${esc(t)}</span>`)
            .join(''),
        ),
        orgs: markup(orgs),
        payers: markup(payers),
      }),
      WIZARD_JS,
    ),
  );
}

/** POST /api/auth/patient: the eligibility search behind the Patient step. */
export async function apiPatient(req: Request, res: Response) {
  const s = sessionOf(req, PORTAL);
  if (s?.stage !== 'in') return json(res, { error: 'Your session has expired. Sign in again.' });
  const q = await bodyOf(req);
  if (!q.memberId || !q.dob) return json(res, { error: 'Member ID and date of birth are required.' });
  const matches = findMembers(q);
  if (!matches.length)
    return json(res, { error: 'No matching patient found. Check the member ID, date of birth and name.' });
  const first = matches[0];
  if (!first) return json(res, { error: 'No matching patient found. Check the member ID, date of birth and name.' });
  const drafted = (s.data.drafted ??= {});
  const draft = Boolean(drafted[first.id]);
  drafted[first.id] = true;
  json(res, { matches, draft });
}

/** POST /api/auth/npi: the NPI registry check. */
export async function apiNpi(req: Request, res: Response) {
  const { npi } = pick(await bodyOf(req), 'npi');
  const found = PROVIDERS.find((p) => p.npi === npi.trim());
  json(res, found ? { ok: true, name: found.name } : { ok: false });
}

/** Whether the payer hands this service to a vendor. */
export function vendorFor(q: Fields) {
  if (trainingSession()) return null;
  const payer = PAYERS.find((p) => p.name === q.payer);
  return q.category === 'Diagnostic Imaging' && payer?.vendor ? payer.vendor : null;
}

/** Display names of the vendors Availity hands imaging requests to. */
export const VENDOR_NAMES: Partial<Record<Portal, string>> = {
  carelon: 'Carelon Medical Benefits Management (mock)',
  radmd: 'RadMD (mock)',
};

/** POST /api/auth/route: tells the review screen where the request goes. */
export async function apiRoute(req: Request, res: Response) {
  const vendor = vendorFor(await bodyOf(req));
  json(
    res,
    vendor ? { vendor, vendorName: VENDOR_NAMES[vendor], vendorHost: origin(vendor).replace('http://', '') } : {},
  );
}

/** POST /api/auth/submit: files the request, or hands it to the vendor through a one-time SSO link. */
export async function apiSubmit(req: Request, res: Response) {
  const s = sessionOf(req, PORTAL);
  if (s?.stage !== 'in') return json(res, { error: 'Your session has expired. The request was not submitted.' });
  const q = pick(
    await bodyOf(req),
    'member',
    'payer',
    'cpt',
    'icd',
    'provider',
    'facility',
    'serviceDate',
    'category',
    'force',
  );
  const dup = authsOn(PORTAL).find((a) => a.member === q.member && a.cpt === q.cpt && a.status !== 'Denied');
  if (dup && !q.force) return json(res, { duplicate: dup.ref });
  const ref = `AUT-2026-${String(REFERENCE_BASE + caseRecords().length).padStart(REFERENCE_DIGITS, '0')}`;
  const vendor = vendorFor(q);
  const date = normDate(q.serviceDate);
  saveCase({
    ref,
    portal: PORTAL,
    member: q.member,
    payer: q.payer,
    cpt: q.cpt,
    icd: q.icd,
    provider: q.provider,
    facility: q.facility,
    from: date,
    to: date,
    status: vendor ? 'Routed to vendor' : 'Pended - Clinical Review',
    vendorRef: null,
    history: [
      [new Date().toLocaleString(), 'Submitted', vendor ? `Delegated to ${VENDOR_NAMES[vendor]}` : 'Request received'],
    ],
    notes: 'Submitted through the mock portal; no clinical notes attached.',
    letter: 'No determination yet.',
  });
  if (!vendor) return json(res, { ref, status: 'Pended - Clinical Review' });
  const token = randomBytes(SSO_TOKEN_BYTES).toString('hex');
  handoffs.set(token, { ...q, ref, vendor, user: s.user });
  json(res, { ref, handoff: `${origin(vendor)}/sso?token=${token}` });
}
