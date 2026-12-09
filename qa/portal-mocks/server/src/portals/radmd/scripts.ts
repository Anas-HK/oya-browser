/** Scripts that run inside RadMD pages: the request steps. */
/** The request page: member, physician and diagnosis lookups, step checks, review and submit. */
export const REQUEST_JS = `
const $ = (id) => document.getElementById(id); const q = {};
const radio = (n) => document.querySelector('[name=' + n + ']:checked')?.value;
const gates = [
  () => $('HealthPlan').value ? '' : 'Select a health plan.',
  () => q.member ? '' : 'Search for the member and select them.',
  () => q.physician ? '' : 'Search for the physician NPI and select them.',
  () => $('Exam').value && q.icd ? '' : 'Choose an exam and look up a valid diagnosis code.',
  () => /^\\d{10}$/.test($('FacilityNpi').value.trim()) && /^\\d{2}\\/\\d{2}\\/\\d{4}$/.test($('Dos').value.trim()) && $('ContactName').value.trim() ? '' : 'Facility NPI (10 digits), date of service (MM/DD/YYYY) and contact name are required.',
  () => radio('prior') && radio('conservative') ? '' : 'Answer both clinical questions.',
];
document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => { const n = +b.dataset.go; const problem = gates[n]();
  $('Err').textContent = problem; if (problem) return;
  document.querySelector('[data-s="' + (n + 1) + '"]').classList.remove('hidden'); if (n === 5) review(); }));
function pickList(box, items, fmt, onPick) { box.replaceChildren(); if (!items.length) return (box.textContent = 'No results found.');
  for (const it of items) { const l = document.createElement('label'); l.style.fontWeight = 400; const r = document.createElement('input'); r.type = 'radio'; r.name = box.id; r.style.width = 'auto';
    r.onchange = () => onPick(it); l.append(r, ' ' + fmt(it)); box.append(l, document.createElement('br')); } }
$('FindMember').addEventListener('click', async () => { $('MemberResults').textContent = 'Searching...'; await mock.wait(800);
  const r = await mock.post('/RadMD/api/member', { memberId: $('MemberId').value, dob: $('MemberDob').value, last: $('MemberLast').value });
  pickList($('MemberResults'), r, (m) => m.last + ', ' + m.first + '  DOB ' + m.dob + '  ' + m.id, (m) => (q.member = m)); });
$('FindPhysician').addEventListener('click', async () => { $('PhysicianResults').textContent = 'Searching...'; await mock.wait(600);
  const r = await mock.post('/RadMD/api/physician', { npi: $('PhysicianNpi').value });
  pickList($('PhysicianResults'), r, (p) => p.name + '  NPI ' + p.npi, (p) => (q.physician = p)); });
$('ExamCategory').addEventListener('change', () => { for (const o of $('Exam').options) o.hidden = o.value && o.dataset.cat !== $('ExamCategory').value; $('Exam').value = ''; });
$('IcdLookup').addEventListener('click', async () => { const r = await mock.post('/RadMD/api/icd', { code: $('Icd').value }); q.icd = r.code || null; $('IcdText').textContent = r.code ? r.code + ' ' + r.text : 'Diagnosis code not found.'; });
const request = () => ({ payer: $('HealthPlan').value, member: q.member.id, provider: q.physician.npi, cpt: $('Exam').value, icd: q.icd, facility: $('FacilityNpi').value.trim(), serviceDate: $('Dos').value.trim(),
  contact: $('ContactName').value + ' ' + $('ContactPhone').value, prior: radio('prior'), conservative: radio('conservative') });
function review() { const r = request(); const t = document.createElement('table');
  for (const [k, v] of [['Health plan', r.payer], ['Member', q.member.first + ' ' + q.member.last + ' (' + r.member + ')'], ['Ordering physician', q.physician.name], ['Exam', $('Exam').selectedOptions[0].text], ['Diagnosis', $('IcdText').textContent],
    ['Facility NPI', r.facility], ['Date of service', r.serviceDate], ['Contact', r.contact], ['Prior imaging in 12 months', r.prior], ['6 weeks conservative treatment', r.conservative]]) { const tr = t.insertRow(); tr.insertCell().textContent = k; tr.insertCell().textContent = v; }
  $('Review').replaceChildren(t); }
$('SubmitRequest').addEventListener('click', async () => { $('SubmitRequest').disabled = true; const r = await mock.post('/RadMD/api/submit', request()); await mock.wait(700);
  if (r.error) { $('SubmitRequest').disabled = false; return ($('Err').textContent = r.error); }
  $('Done').innerHTML = '<p>Request submitted. Tracking number <strong id="TrackingNumber"></strong>. Status: <strong id="RequestStatus"></strong>.</p>'; $('TrackingNumber').textContent = r.ref; $('RequestStatus').textContent = r.status; });`;
