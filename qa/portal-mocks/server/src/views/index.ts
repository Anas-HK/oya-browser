/** Views and lookups every portal shares: typeaheads, member search, dates and case pages. */
import { DATE_PART_WIDTH } from '../core/constants.ts';
import type { Authorization, Portal } from '../types/index.ts';
import { markup, renderTemplate } from './template.ts';
import { esc, caseRecords } from '../core/index.ts';
import { AUTHS, CPTS, ICDS, MEMBERS, PROVIDERS } from '../fixtures/index.ts';

/** Typeahead sources, all matched on code/NPI or name: GET /lookup/<kind>?q= */
export const LOOKUPS: Record<string, (q: string) => unknown[]> = {
  providers: (q) =>
    PROVIDERS.filter((p) => p.kind === 'provider' && hit(q, p.npi, p.name)).map((p) => ({
      label: `${p.name} (NPI ${p.npi})`,
      ...p,
    })),
  facilities: (q) =>
    PROVIDERS.filter((p) => p.kind === 'facility' && hit(q, p.npi, p.name)).map((p) => ({
      label: `${p.name} (NPI ${p.npi})`,
      ...p,
    })),
  cpts: (q) => CPTS.filter((c) => hit(q, c.code, c.text)).map((c) => ({ label: `${c.code} - ${c.text}`, ...c })),
  icds: (q) => ICDS.filter((c) => hit(q, c.code, c.text)).map((c) => ({ label: `${c.code} - ${c.text}`, ...c })),
};

/** True when the query appears in any of the fields, ignoring case and dots. */
const hit = (q: string, ...fields: string[]) =>
  fields.some((f) => f.toLowerCase().replace(/\./g, '').includes(q.toLowerCase().replace(/\./g, '').trim()));

/** Members matching a search; every given field must match. */
export function findMembers({
  memberId = '',
  dob = '',
  first = '',
  last = '',
}: Partial<Record<'memberId' | 'dob' | 'first' | 'last', string>>) {
  const same = (a: string, b: string) => !b || a.toLowerCase() === b.trim().toLowerCase();
  const dobOk = (d: string) => !dob || normDate(d) === normDate(dob);
  return MEMBERS.filter((m) => same(m.id, memberId) && dobOk(m.dob) && same(m.first, first) && same(m.last, last));
}

/** A date in any common shape as MM/DD/YYYY, or '' when it does not parse. */
export function normDate(s: string) {
  const t = (s || '').trim();
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(t);
  if (m) {
    const [, month = '', day = '', year = ''] = m;
    return `${month.padStart(DATE_PART_WIDTH, '0')}/${day.padStart(DATE_PART_WIDTH, '0')}/${year}`;
  }
  const d = new Date(t.replace(/(\d)(st|nd|rd|th)\b/, '$1'));
  return Number.isNaN(d.getTime())
    ? ''
    : `${String(d.getMonth() + 1).padStart(DATE_PART_WIDTH, '0')}/${String(d.getDate()).padStart(DATE_PART_WIDTH, '0')}/${d.getFullYear()}`;
}

/** The authorizations one portal can see: the seeded ones plus what was submitted there. */
export const authsOn = (portal: Portal) => [
  ...AUTHS.filter((a) => a.portal === portal),
  ...caseRecords().filter((a) => a.portal === portal),
];

/** Name lookups for display. */
const memberName = (id: string) => {
  const m = MEMBERS.find((x) => x.id === id);
  return m ? `${m.first} ${m.last}` : id;
};
const providerName = (npi: string) => PROVIDERS.find((p) => p.npi === npi)?.name || npi;
const codeText = (list: { code: string; text: string }[], code: string) =>
  list.find((c) => c.code === code)?.text || '';

/** A table of cases, each linking to its detail page. */
export function caseTable(auths: Authorization[], hrefOf: (record: Authorization) => string) {
  if (!auths.length) return '<p class="muted">No requests match your search.</p>';
  const rows = auths
    .map(
      (a) =>
        `<tr><td><a href="${hrefOf(a)}">${esc(a.ref)}</a></td><td>${esc(memberName(a.member))}</td><td>${esc(a.member)}</td><td>${esc(a.cpt)}</td><td>${esc(a.from)} - ${esc(a.to)}</td><td>${esc(a.status)}</td></tr>`,
    )
    .join('');
  return `<table><thead><tr><th>Reference #</th><th>Patient</th><th>Member ID</th><th>Procedure</th><th>Dates of service</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/** Everything on file for one case: what a summary is written from. */
export function caseDetail(a: Authorization) {
  const history = a.history
    .map(([when, what, note]) => `<tr><td>${esc(when)}</td><td>${esc(what)}</td><td>${esc(note)}</td></tr>`)
    .join('');
  return renderTemplate('case-detail', {
    ref: a.ref,
    status: a.status,
    relatedRef: markup(a.vendorRef ? ` &middot; <strong>Related reference:</strong> ${esc(a.vendorRef)}` : ''),
    patientName: memberName(a.member),
    memberId: a.member,
    payer: a.payer,
    cpt: a.cpt,
    cptText: codeText(CPTS, a.cpt),
    icd: a.icd,
    icdText: codeText(ICDS, a.icd),
    providerName: providerName(a.provider),
    providerNpi: a.provider,
    facilityName: providerName(a.facility),
    facilityNpi: a.facility,
    from: a.from,
    to: a.to,
    attachment: a.attachment ? `${a.attachment.name} (${a.attachment.bytes} bytes)` : 'None',
    history: markup(history),
    notes: a.notes,
    letter: a.letter,
  });
}
