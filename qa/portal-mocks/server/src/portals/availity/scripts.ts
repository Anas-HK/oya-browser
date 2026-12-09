/** Scripts that run inside Availity pages: the sign-in app and the request wizard. */
/** The sign-in single-page app: login, factor choice and code views, routed by URL hash. */
export const LOGIN_JS = `
const app = document.getElementById('app');
const views = {
  login: () => \`<h1>Sign In</h1>
    <form id="f"><label for="userId">User ID</label><input id="userId" name="userId" placeholder="Enter your user ID." autocomplete="username" required>
    <label for="password">Password</label><div style="display:flex;gap:6px;max-width:420px"><input id="password" name="password" type="password" placeholder="Enter your password." autocomplete="current-password" required>
    <button type="button" class="sec" aria-label="password visibility" onclick="password.type=password.type==='password'?'text':'password'">Show</button></div>
    <div id="err" class="err" role="alert"></div><p><button class="pri" type="submit">Sign In</button></p>
    <div class="forgot"><a href="#">Forgot your user ID?</a><a href="#">Forgot your password?</a></div></form>
    <p class="note"><strong>Note:</strong> Your Availity account and login credentials belong only to you. Sharing accounts may violate HIPAA regulations regarding data privacy.</p>\`,
  '2sv': () => \`<h1>2-Step Authentication</h1><p>Choose how you want to receive your verification code.</p>
    <form id="f">\${(state.methods||[]).map((m,i)=>\`<label style="font-weight:400"><input type="radio" name="method" value="\${m.id}" style="width:auto" \${i?'':'checked'}> \${m.label}</label>\`).join('')}
    <div id="err" class="err" role="alert"></div><p><button class="pri" type="submit">Continue</button></p></form>\`,
  code: () => \`<h1>Enter Verification Code</h1><p>\${state.hint||''}</p>
    <form id="f"><label for="code">Verification code</label><input id="code" name="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code">
    <label style="font-weight:400"><input type="checkbox" id="trust" style="width:auto"> Remember this device for 30 days</label>
    <div id="err" class="err" role="alert"></div><p><button class="pri" type="submit">Verify</button></p></form>\`,
};
const state = JSON.parse(sessionStorage.getItem('mock2sv') || '{}');
const actions = {
  login: async () => mock.post('/api/login', { userId: userId.value, password: password.value }),
  '2sv': async () => mock.post('/api/2sv/choose', { method: document.querySelector('[name=method]:checked').value }),
  code: async () => mock.post('/api/2sv/verify', { code: code.value, trust: trust.checked }),
};
function route() {
  const name = (location.hash.match(/^#\\/([\\w-]+)/) || [])[1] || 'login';
  app.innerHTML = views[name] ? views[name]() : views.login();
  document.getElementById('f').addEventListener('submit', async (e) => {
    e.preventDefault(); const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
    await mock.wait(600); const r = await actions[name](); btn.disabled = false;
    if (r.error) { document.getElementById('err').textContent = r.error; return; }
    Object.assign(state, r.state || {}); sessionStorage.setItem('mock2sv', JSON.stringify(state));
    if (r.next.startsWith('#')) location.hash = r.next; else location.href = r.next;
  });
}
addEventListener('hashchange', route); route();`;

/** The six-step authorization request wizard: validation, lookups, review and submit. */
export const WIZARD_JS = `
const $ = (id) => document.getElementById(id); const picked = {}; let step = 0;
function show(n) { step = n; document.querySelectorAll('[data-panel]').forEach((p) => p.classList.toggle('hidden', +p.dataset.panel !== n));
  document.querySelectorAll('[data-step]').forEach((s) => s.classList.toggle('on', +s.dataset.step === n)); }
const need = (n, checks) => { const miss = checks.filter(([ok]) => !ok).map(([, m]) => m); $('e' + n).textContent = miss.join(' '); return !miss.length; };
const checks = [
  () => need(0, [[$('organization').value, 'Organization is required.'], [$('payer').value, 'Payer is required.'], [$('requestType').value, 'Request type is required.']]),
  () => need(1, [[picked.member, 'Search for and select the patient.']]),
  () => need(2, [[picked.provider, 'Select an ordering provider from the list.'], [picked.facility, 'Select a facility from the list.'], [picked.npiOk, 'Site of service NPI is not valid.'], [$('pos').value, 'Place of service is required.'], [/^\\d{2}\\/\\d{2}\\/\\d{4}$/.test($('serviceDate').value.trim()), 'Service date must be MM/DD/YYYY.']]),
  () => need(3, [[picked.cpt, 'Select a procedure code from the list.'], [!picked.cpt?.imaging || picked.category, 'Select a service category.'], [picked.icd, 'Select a diagnosis from the list.'], [+$('quantity').value > 0, 'Quantity must be at least 1.']]),
  () => need(4, [[$('contactName').value.trim(), 'Contact name is required.'], [/\\d{3}\\D?\\d{3}\\D?\\d{4}/.test($('contactPhone').value), 'Enter a 10-digit phone number.']]),
];
document.querySelectorAll('[data-next]').forEach((b) => b.addEventListener('click', () => { if (checks[step]()) { if (step === 4) review(); show(step + 1); } }));
$('search').addEventListener('click', async () => {
  $('results').innerHTML = ''; $('searching').classList.remove('hidden'); picked.member = null;
  const r = await mock.post('/api/auth/patient', { payer: $('payer').value, memberId: $('memberId').value, dob: $('dob').value, first: $('firstName').value, last: $('lastName').value });
  await mock.wait(900); $('searching').classList.add('hidden');
  if (r.error) return ($('e1').textContent = r.error);
  $('e1').textContent = ''; $('draft').classList.toggle('hidden', !r.draft);
  const t = document.createElement('table'); t.innerHTML = '<thead><tr><th>Name</th><th>Member ID</th><th>DOB</th><th>Plan</th><th></th></tr></thead>';
  for (const m of r.matches) { const tr = t.insertRow(); for (const v of [m.first + ' ' + m.last, m.id, m.dob, m.plan + ' ' + m.group]) tr.insertCell().textContent = v;
    const b = document.createElement('button'); b.className = 'sec'; b.textContent = 'Select'; b.onclick = () => { picked.member = m; b.textContent = 'Selected'; }; tr.insertCell().appendChild(b); }
  $('results').appendChild(t);
});
$('fresh').addEventListener('click', () => $('draft').classList.add('hidden'));
$('resume').addEventListener('click', () => { $('draft').innerHTML = '<p class="err">This request was saved with answers the payer rejected. Start a new request instead.</p>'; });
mock.typeahead($('provider'), '/lookup/providers?q=', (p) => { picked.provider = p; $('providerNet').innerHTML = '<span class="badge' + (p.network === 'In Network' ? '' : ' warn') + '">' + p.network + '</span>'; });
mock.typeahead($('facility'), '/lookup/facilities?q=', (p) => { picked.facility = p; $('facilityNet').innerHTML = '<span class="badge">' + p.network + '</span>'; if (!$('facilityNpi').value) { $('facilityNpi').value = p.npi; $('facilityNpi').dispatchEvent(new Event('change')); } });
$('facilityNpi').addEventListener('change', async () => { picked.npiOk = false; $('npiCheck').innerHTML = '<span class="spin">Validating NPI...</span>'; await mock.wait(700);
  const r = await mock.post('/api/auth/npi', { npi: $('facilityNpi').value }); picked.npiOk = r.ok; $('npiCheck').innerHTML = r.ok ? '<span class="ok">Validated: ' + r.name + '</span>' : '<span class="err">NPI not found</span>'; });
mock.typeahead($('cpt'), '/lookup/cpts?q=', (c) => { picked.cpt = c; picked.category = null; $('catChosen').textContent = ''; $('category').classList.toggle('hidden', !c.imaging); });
document.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', () => { picked.category = b.dataset.cat; $('catChosen').textContent = 'Category: ' + b.dataset.cat; }));
mock.typeahead($('icd'), '/lookup/icds?q=', (c) => { picked.icd = c; });
const request = () => ({ org: $('organization').value, payer: $('payer').value, requestType: $('requestType').value, member: picked.member?.id, provider: picked.provider?.npi, facility: picked.facility?.npi,
  facilityNpi: $('facilityNpi').value, pos: $('pos').value, serviceDate: $('serviceDate').value.trim(), cpt: picked.cpt?.code, category: picked.category, quantity: +$('quantity').value, icd: picked.icd?.code,
  contact: { name: $('contactName').value, phone: $('contactPhone').value, fax: $('contactFax').value, email: $('contactEmail').value } });
async function review() {
  const q = request(); const rows = [['Payer', q.payer], ['Patient', picked.member.first + ' ' + picked.member.last + ' (' + q.member + ')'], ['Ordering provider', picked.provider.label], ['Facility', picked.facility.label],
    ['Place of service', $('pos').selectedOptions[0].text], ['Service date', q.serviceDate], ['Procedure', picked.cpt.label + ' x ' + q.quantity + (q.category ? ' (' + q.category + ')' : '')], ['Diagnosis', picked.icd.label], ['Contact', q.contact.name + ', ' + q.contact.phone]];
  const t = document.createElement('table'); for (const [k, v] of rows) { const tr = t.insertRow(); tr.insertCell().textContent = k; tr.insertCell().textContent = v; } $('review').replaceChildren(t);
  const r = await mock.post('/api/auth/route', q); $('routing').innerHTML = '';
  if (r.vendor) { $('submit').textContent = 'Continue to ' + r.vendorName;
    $('routing').innerHTML = '<p>This payer delegates this service to <strong>' + r.vendorName + '</strong>. Clinical questions are completed on their site, which opens in a new tab.</p><p class="muted">Vendor site: ' + r.vendorHost + '</p>'; }
}
$('back').addEventListener('click', () => show(4));
$('submit').addEventListener('click', async () => {
  const b = $('submit'); b.disabled = true; await mock.wait(800); const r = await mock.post('/api/auth/submit', { ...request(), force: !$('dup').classList.contains('hidden') }); b.disabled = false;
  if (r.error) return ($('e5').textContent = r.error);
  if (r.duplicate) { $('dup').classList.remove('hidden'); $('dup').innerHTML = '<strong>Possible duplicate request.</strong> A request for this patient and procedure already exists (' + r.duplicate + '). Press ' + b.textContent + ' again to continue anyway.'; return; }
  if (r.handoff) { window.open(r.handoff, '_blank'); $('routing').innerHTML = '<p class="ok">Request ' + r.ref + ' sent to the vendor. Continue in the new tab.</p>'; b.disabled = true; return; }
  document.querySelector('[data-panel="5"]').innerHTML = '<h2>Request submitted</h2><p>Reference number <strong id="ref">' + r.ref + '</strong>. Status: <strong>' + r.status + '</strong>.</p><p><a href="/public/apps/authorizations/inquiry/' + r.ref + '">View request</a></p>';
});
show(0);`;
