/** RadMD request steps: patient, physician, procedure, CPT and submission. */
import { bodyOf, esc, html, json, pick, redirect, sessionOf, caseRecords, saveCase } from '../../core/index.ts';
import { CPTS, ICDS, PAYERS, PROVIDERS } from '../../fixtures/index.ts';
import type { Fields, Request, Response, Session } from '../../types/index.ts';
import { normDate } from '../../views/index.ts';
import { markup, renderTemplate } from '../../views/template.ts';
import { REQUEST_JS } from './scripts.ts';
import { frame, PORTAL, signedIn } from './layout.ts';
import { patientSelection } from './patient.ts';
import { findPhysicians, physicianForm, physicianOf } from './physician.ts';
import { cptForm, PROCEDURE_CODES, PROCEDURE_JS, procedureForm } from './procedure.ts';
import { patientForm, RADMD_PATHS } from './views.ts';

/** First generated RadMD fixture reference. */
const REFERENCE_BASE = 7800;

/** GET the verified first step; only mock data is retained on subsequent local posts. */
export function patientPage(req: Request, res: Response, error = '', values: Fields = {}) {
  const s = signedIn(req, res);
  if (s) html(res, frame('Exam Request - Member', patientForm(error, values), s));
}

/** POST patient identification and continue only when the fixture record matches. */
export async function patientPost(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (!s) return;
  const fields = await bodyOf(req);
  const selected = patientSelection(fields);
  if ('error' in selected) {
    patientPage(req, res, selected.error, fields);
    return;
  }
  s.data.radmdPatient = selected;
  redirect(res, RADMD_PATHS.physician);
}

/** GET physician search or select a local result through the observed query parameter. */
export function physicianPage(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (!s) return;
  if (!s.data.radmdPatient) return redirect(res, RADMD_PATHS.patient);
  const id = new URL(req.url || '/', 'http://mock').searchParams.get('setphys');
  if (id) return choosePhysician(res, s, id);
  html(res, frame('Exam Request - Physician', physicianForm(s.data.radmdPatient, {}, []), s));
}

/** Keep physician selection in the current mock session and never call a real directory. */
export function choosePhysician(res: Response, s: Session, id: string) {
  if (!s.data.radmdPatient) return redirect(res, RADMD_PATHS.patient);
  const physician = physicianOf(id);
  if (!physician)
    return html(
      res,
      frame('Exam Request - Physician', physicianForm(s.data.radmdPatient, {}, [], 'Physician not found.'), s),
    );
  s.data.radmdPatient.physician = physician;
  redirect(res, RADMD_PATHS.procedure);
}

/** POST search values back to the same legacy-style form with fixture-only results. */
export async function physicianPost(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (!s) return;
  if (!s.data.radmdPatient) return redirect(res, RADMD_PATHS.patient);
  const fields = await bodyOf(req);
  html(res, frame('Exam Request - Physician', physicianForm(s.data.radmdPatient, fields, findPhysicians(fields)), s));
}

/** Display the captured procedure form with the selected fixture patient. */
export function procedurePage(req: Request, res: Response, error = '') {
  const s = signedIn(req, res);
  if (!s) return;
  if (!s.data.radmdPatient?.physician) return redirect(res, RADMD_PATHS.physician);
  html(res, frame('Exam Request - Procedure', procedureForm(s.data.radmdPatient, error), s, PROCEDURE_JS));
}

/** Validate procedure selection before displaying the CPT chooser. */
export async function procedurePost(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (!s?.data.radmdPatient?.physician) return redirect(res, RADMD_PATHS.physician);
  const fields = await bodyOf(req);
  const value = fields.CurrentExamsListBox;
  if (typeof value !== 'string' || !Object.hasOwn(PROCEDURE_CODES, value))
    return procedurePage(
      req,
      res,
      'Choose one supported mock procedure: Brain CT, Sinus CT, Lumbar Spine MRI, Cervical Spine MRI, or Knee MRI.',
    );
  s.data.radmdPatient.procedure = value;
  redirect(res, RADMD_PATHS.cpt);
}

/** Select the requested CPT explicitly; never infer a clinical code. */
export function cptPage(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (!s) return;
  const selected = s.data.radmdPatient;
  if (!selected?.procedure) return redirect(res, RADMD_PATHS.procedure);
  const code = new URL(req.url || '/', 'http://mock').searchParams.get('c');
  if (code && PROCEDURE_CODES[selected.procedure]?.includes(code)) {
    selected.cpt = code;
    return redirect(res, RADMD_PATHS.continuation);
  }
  html(res, frame('Exam Request - Exam', cptForm(selected), s));
}

/** Seed the reconstructed continuation from the verified patient-entry form. */
export function patientSeed(s: Session) {
  if (!s.data.radmdPatient) return '';
  const selected = JSON.stringify(s.data.radmdPatient).replace(/</g, '\\u003c');
  return `const selectedPatient=${selected};q.member=selectedPatient.member;q.physician=selectedPatient.physician;if(selectedPatient.cpt){const code=selectedPatient.cpt;$('ExamCategory').value=code.startsWith('70')?'CT':'MR';if(![...$('Exam').options].some(o=>o.value===code))$('Exam').add(new Option(code+' Selected procedure',code));$('Exam').value=code;}$('HealthPlan').value=selectedPatient.plan;document.querySelectorAll('[data-s="0"],[data-s="1"]').forEach(e=>e.classList.add('hidden'));document.querySelector('[data-s="'+(q.physician?'3':'2')+'"]').classList.remove('hidden');`;
}

/** GET the request page: every section is here, each opened by the previous one's Continue. */
export function requestPage(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (!s) return;
  const plans = PAYERS.map((p) => `<option>${esc(p.name)}</option>`).join('');
  const cats = [
    ['CT', 'CT/CTA'],
    ['MR', 'MRI/MRA'],
  ]
    .map(([v, t]) => `<option value="${v}">${t}</option>`)
    .join('');
  const exams = CPTS.filter((c) => c.imaging)
    .map(
      (c) =>
        `<option value="${c.code}" data-cat="${c.text.startsWith('MRI') ? 'MR' : 'CT'}">${c.code} ${esc(c.text)}</option>`,
    )
    .join('');
  html(
    res,
    frame(
      'Request Authorization',
      renderTemplate('radmd-request', { plans: markup(plans), cats: markup(cats), exams: markup(exams) }),
      s,
      REQUEST_JS + patientSeed(s),
    ),
  );
}

/** POST physician NPI search. */
export async function apiPhysician(req: Request, res: Response) {
  const npi = pick(await bodyOf(req), 'npi').npi.trim();
  json(
    res,
    PROVIDERS.filter((p) => p.kind === 'provider' && p.npi === npi),
  );
}

/** POST ICD lookup. */
export async function apiIcd(req: Request, res: Response) {
  const code = pick(await bodyOf(req), 'code')
    .code.trim()
    .toLowerCase();
  json(res, ICDS.find((c) => c.code.toLowerCase() === code) ?? {});
}

/** POST submit: files the request with a tracking number. */
export async function apiSubmit(req: Request, res: Response) {
  const s = sessionOf(req, PORTAL);
  if (s?.stage !== 'in') return json(res, { error: 'Your session has expired. Please log in again.' });
  const q = pick(
    await bodyOf(req),
    'member',
    'payer',
    'cpt',
    'icd',
    'provider',
    'facility',
    'serviceDate',
    'conservative',
    'prior',
    'contact',
  );
  const ref = `RAD-${REFERENCE_BASE + caseRecords().length}-2026`;
  const status = q.conservative === 'Yes' ? 'Approved' : 'In Review';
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
    status,
    vendorRef: null,
    history: [
      [new Date().toLocaleString(), 'Submitted', 'Request received via RadMD'],
      [
        new Date().toLocaleString(),
        status,
        status === 'Approved' ? 'Criteria met on submission' : 'Assigned to physician reviewer',
      ],
    ],
    notes: `Prior imaging in last 12 months: ${q.prior}. Six weeks conservative treatment: ${q.conservative}. Contact: ${q.contact}.`,
    letter: status === 'Approved' ? 'Approved on submission.' : 'Under physician review.',
  });
  json(res, { ref, status });
}
