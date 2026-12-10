/** Carelon order entry: new order, clinical questions, documents and submission. */
import { MAX_UPLOAD_BYTES } from '../../core/constants.ts';
import { boundedBody, bodyOf, esc, html, pick, redirect, caseRecords, saveCase } from '../../core/index.ts';
import { CPTS, PAYERS } from '../../fixtures/index.ts';
import type { Attachment, Request, Response } from '../../types/index.ts';
import { findMembers, normDate } from '../../views/index.ts';
import { markup, renderTemplate } from '../../views/template.ts';
import { PORTAL, frame, signedIn } from './layout.ts';
import { DOCS_FORM, QUESTIONS, questionForm, reviewPage } from './views.ts';

/** First generated Carelon fixture reference. */
const REFERENCE_BASE = 88130000;

/** GET /Order/New: direct order entry. */
export function newOrderPage(req: Request, res: Response, error = '') {
  const s = signedIn(req, res);
  if (!s) return;
  const plans = PAYERS.filter((p) => p.vendor === PORTAL)
    .map((p) => `<option>${esc(p.name)}</option>`)
    .join('');
  const cpts = CPTS.filter((c) => c.imaging)
    .map((c) => `<option value="${c.code}">${c.code} - ${esc(c.text)}</option>`)
    .join('');
  html(
    res,
    frame(
      'Request an Order',
      renderTemplate('carelon-new-order', { plans: markup(plans), cpts: markup(cpts), error }),
      s,
    ),
  );
}

/** POST /Order/New: checks the member and starts the clinical questions. */
export async function newOrderPost(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (!s) return;
  const q = pick(await bodyOf(req), 'memberId', 'dob', 'payer', 'provider', 'facility', 'cpt', 'icd', 'serviceDate');
  const member = findMembers({ memberId: q.memberId, dob: q.dob })[0];
  if (!q.payer || !q.cpt) {
    newOrderPage(req, res, 'Health plan and procedure are required.');
    return;
  }
  if (!member) {
    newOrderPage(req, res, 'Member not found for this health plan. Check the member ID and date of birth.');
    return;
  }
  s.data.order = {
    payer: q.payer,
    member: member.id,
    provider: q.provider,
    facility: q.facility,
    cpt: q.cpt,
    icd: q.icd.toUpperCase(),
    serviceDate: q.serviceDate,
    via: 'ProviderPortal',
  };
  redirect(res, '/Order/Questions');
}

/** GET /Order/Questions: the next unanswered question, then documents, then review. */
export function questionsPage(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (!s) return;
  const o = s.data.order;
  if (!o) return redirect(res, '/Order/New');
  if (o.answers?.performed === 'Yes')
    return html(
      res,
      frame(
        'Retro request',
        '<h1>Retro request</h1><p class="err">Requests for services already performed must be submitted by phone as a retrospective review.</p>',
        s,
      ),
    );
  const next = QUESTIONS.find(([name]) => !o.answers?.[name]);
  if (next) return html(res, frame('Clinical questions', questionForm(o, next), s));
  if (!o.docsDone) return html(res, frame('Clinical documentation', DOCS_FORM, s));
  html(res, frame('Review', reviewPage(o), s));
}

/** POST an answer. */
export async function questionsPost(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (!s?.data.order) return;
  const body = await bodyOf(req);
  const next = QUESTIONS.find(([name]) => !s.data.order?.answers?.[name]);
  const answer = next && body[next[0]];
  if (next && answer) (s.data.order.answers ??= {})[next[0]] = answer;
  redirect(res, '/Order/Questions');
}

/** POST the documents step: keeps the attached file's name and size, never its contents. */
export async function documentsPost(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (!s?.data.order) return;
  const raw = (await boundedBody(req, MAX_UPLOAD_BYTES)).toString('latin1');
  s.data.order.attachment = uploadedFile(raw);
  s.data.order.docsDone = true;
  redirect(res, '/Order/Questions');
}

/** POST /Order/Submit: files the order; the answers decide the status. */
export function submitOrder(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (!s?.data.order) return;
  const o = s.data.order;
  const meets =
    o.answers?.duration === 'More than 12 weeks' && o.answers.conservative === 'Yes' && o.answers.surgical === 'Yes';
  const ref = `CMB-${REFERENCE_BASE + caseRecords().length}`;
  const date = normDate(o.serviceDate);
  const status = meets ? 'Approved' : 'Pended - Clinical Review';
  saveCase({
    ref,
    portal: PORTAL,
    member: o.member,
    payer: o.payer,
    cpt: o.cpt,
    icd: o.icd,
    provider: o.provider,
    facility: o.facility,
    from: date,
    to: date,
    status,
    vendorRef: o.ref || null,
    attachment: o.attachment ?? null,
    history: [
      [new Date().toLocaleString(), 'Order received', `Via ${o.via}`],
      [new Date().toLocaleString(), status, meets ? 'Meets guideline on clinical questions' : 'Sent to nurse review'],
    ],
    notes: `Clinical question answers: ${QUESTIONS.map(([n, q]) => `${q} ${o.answers?.[n]}`).join(' ')}`,
    letter: meets ? 'Order approved on the clinical questions.' : 'Order pended for clinical review.',
  });
  s.data.order = null;
  html(
    res,
    frame(
      'Order submitted',
      `<h1>Order submitted</h1><p>Order number <strong id="order">${ref}</strong>. Status: <strong>${status}</strong>.</p><p><a href="/Cases/${ref}">View order</a></p>`,
      s,
    ),
  );
}

/** The file in a multipart form body, by name and byte count; null when none was chosen. */
export function uploadedFile(raw: string): Attachment | null {
  const part = /filename="([^"]+)"[^]*?\r\n\r\n([^]*?)\r\n--/.exec(raw);
  if (!part?.[1]) return null;
  return { name: part[1], bytes: (part[2] ?? '').length };
}
