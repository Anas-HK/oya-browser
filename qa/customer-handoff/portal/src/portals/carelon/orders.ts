/** portals carelon: orders responsibilities. */
import { CARELON_REFERENCE_BASE } from '../../core/constants.ts';
import { bodyOf, esc, html, redirect, submitted } from '../../core/index.ts';
import { CPTS, PAYERS } from '../../fixtures/index.ts';
import type { Request, Response } from '../../types/index.ts';
import { findMembers, normDate } from '../../views/index.ts';
import { renderTemplate } from '../../views/template.ts';
import { P, frame, signedIn } from './layout.ts';
import { DOCS_FORM, QUESTIONS, questionForm, reviewPage } from './views.ts';

/** GET /Order/New: direct order entry. */
export function newOrderPage(req: Request, res: Response, error = '') {
  const s = signedIn(req, res);
  if (!s) return;
  const plans = PAYERS.filter((p) => p.vendor === P)
    .map((p) => `<option>${esc(p.name)}</option>`)
    .join('');
  const cpts = CPTS.filter((c) => c.imaging)
    .map((c) => `<option value="${c.code}">${c.code} - ${esc(c.text)}</option>`)
    .join('');
  html(
    res,
    frame(
      'Request an Order',
      renderTemplate('portals-carelon-orders-newOrderPage', { plans: plans, cpts: cpts, esc: esc(error) }),
      s,
    ),
  );
}

/** POST /Order/New: checks the member and starts the clinical questions. */
export async function newOrderPost(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (!s) return;
  const q = await bodyOf(req);
  const member = findMembers({ memberId: q.memberId, dob: q.dob })[0];
  if (!q.payer || !q.cpt) return newOrderPage(req, res, 'Health plan and procedure are required.');
  if (!member)
    return newOrderPage(req, res, 'Member not found for this health plan. Check the member ID and date of birth.');
  s.data.order = {
    payer: q.payer,
    member: member.id,
    provider: q.provider,
    facility: q.facility,
    cpt: q.cpt,
    icd: String(q.icd).toUpperCase(),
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
  if (!s || !s.data.order) return;
  const body = await bodyOf(req);
  const next = QUESTIONS.find(([name]) => !s.data.order?.answers?.[name]);
  if (next && body[next[0]]) (s.data.order.answers ||= {})[next[0]] = body[next[0]];
  redirect(res, '/Order/Questions');
}

/** POST the documents step: keeps only the attached file's name. */
export async function documentsPost(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (!s || !s.data.order) return;
  let raw = '';
  for await (const chunk of req) raw += chunk.toString('latin1');
  s.data.order.docName = raw.match(/filename="([^"]+)"/)?.[1] || null;
  s.data.order.docsDone = true;
  redirect(res, '/Order/Questions');
}

/** POST /Order/Submit: files the order; the answers decide the status. */
export function submitOrder(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (!s || !s.data.order) return;
  const o = s.data.order;
  const meets =
    o.answers?.duration === 'More than 12 weeks' && o.answers?.conservative === 'Yes' && o.answers?.surgical === 'Yes';
  const ref = `CMB-${CARELON_REFERENCE_BASE + submitted.length}`;
  const date = normDate(o.serviceDate);
  const status = meets ? 'Approved' : 'Pended - Clinical Review';
  submitted.push({
    ref,
    portal: P,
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
