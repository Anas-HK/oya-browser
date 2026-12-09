/** Carelon clinical-question, documents and review screens. */
import { esc } from '../../core/index.ts';
import type { Order, Question } from '../../types/index.ts';

/** The clinical questions, one screen each: [name, question, options]. */
export const QUESTIONS: Question[] = [
  ['performed', 'Has this procedure been performed?', ['No', 'Yes']],
  [
    'duration',
    'How long have the symptoms been present?',
    ['Less than 4 weeks', '4 to 12 weeks', 'More than 12 weeks'],
  ],
  [
    'conservative',
    'Has the patient completed conservative medical management (for example antibiotics and/or nasal steroids)?',
    ['Yes', 'No'],
  ],
  ['surgical', 'Is this study requested for surgical planning?', ['Yes', 'No']],
  ['complication', 'Is there evidence of an orbital or intracranial complication?', ['No', 'Yes']],
];

/** One question's form. */
export function questionForm(o: Order, [name, question, options]: Question) {
  const radios = options
    .map((opt) => `<label><input type="radio" name="${name}" value="${esc(opt)}"> ${esc(opt)}</label>`)
    .join('<br>');
  return `<h1>Clinical questions</h1><p class="muted">Order for member ${esc(o.member)} &middot; CPT ${esc(o.cpt)} &middot; ${esc(o.icd)}${o.via === 'Availity' ? ' &middot; handed over from Availity' : ''}</p>
<form method="post" action="/Order/Questions" class="card"><fieldset><legend>${esc(question)}</legend>${radios}</fieldset><p><input type="submit" class="go" value="Next" style="width:auto"></p></form>`;
}

/** The optional clinical-documents upload step. */
export const DOCS_FORM = `<h1>Clinical documentation</h1><form method="post" action="/Order/Documents" enctype="multipart/form-data" class="card">
<label for="clinicals">Attach clinical documentation (PDF, optional)</label><input id="clinicals" name="clinicals" type="file" accept=".pdf,.doc,.docx">
<p><input type="submit" class="go" name="upload" value="Upload and continue" style="width:auto"> <input type="submit" class="plain" name="skip" value="Skip" style="width:auto"></p></form>`;

/** The review screen, whose Submit Order button files the order. */
export function reviewPage(o: Order) {
  const rows = [
    ['Health plan', o.payer],
    ['Member ID', o.member],
    ['Ordering provider NPI', o.provider],
    ['Facility NPI', o.facility],
    ['Procedure', o.cpt],
    ['Diagnosis', o.icd],
    ['Date of service', o.serviceDate],
    ...QUESTIONS.map(([n, q]) => [q, o.answers?.[n]]),
    ['Attached document', o.attachment ? `${o.attachment.name} (${o.attachment.bytes} bytes)` : 'None'],
  ];
  return `<h1>Review your order</h1><table>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>
<form method="post" action="/Order/Submit"><p><input type="submit" class="go" value="Submit Order" style="width:auto"> <a class="btn plain" href="/Home">Save for later</a></p></form>`;
}
