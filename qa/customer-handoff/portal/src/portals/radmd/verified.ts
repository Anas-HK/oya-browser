/** Typed portal implementation; fixture behavior remains local. */
import type { Fields, PatientSelection } from '../../types/index.ts';
/** RadMD menu and patient-entry views observed in the user's authenticated session. */
import { esc } from '../../core/index.ts';
import { HEALTH_PLANS } from './plans.ts';

/** The observed canonical URLs are separate from legacy fixture aliases. */
export const RADMD_PATHS = {
  /** Signed-in landing page. */
  menu: '/RadMD/Common/UserMenu.aspx',
  /** Captured procedure selection. */
  procedure: '/RadMD/AuthRequest/AuthRequestStep3.aspx',
  /** Captured CPT chooser. */
  cpt: '/RadMD/AuthRequest/ProcedureCPT4Codes.aspx',
  /** Empty patient-identification form; no production postback code is copied. */
  patient: '/RadMD/AuthRequest/AuthRequestStep1.aspx',
  /** Existing reconstructed continuation, pending a later-screen reference. */
  continuation: '/RadMD/Request/Start.aspx',
  /** Observed ordering-physician search page. */
  physician: '/RadMD/AuthRequest/Physician.aspx',
};

/** Render the observed header with a fixture username and local-only links. */
export function radmdHeader(user: string) {
  return `<div id="PageHeader"><img src="/mock/assets/evolent.png" alt="Evolent"><div id="HeaderRightDiv"><a id="ProviderResourcesLink" href="/mock/help">Provider Resources</a> <button type="button" id="UserDropDownButton" aria-expanded="false" onclick="const menu=document.getElementById('UserDropDown');menu.hidden=!menu.hidden;this.setAttribute('aria-expanded',String(!menu.hidden))">${esc(user)} ▼</button><nav id="UserDropDown" hidden><a href="${RADMD_PATHS.menu}">Main Menu</a><a href="/RadMD/AuthVerification/Search.aspx">Search for Request</a><a href="/mock/help">Help / FAQ</a><a href="/RadMD/Common/Logout.aspx">Logout</a></nav></div></div>`;
}

/** Recreate the two-column menu, substituting synthetic news and account data. */
export function radmdMenu() {
  return `<div class="radmd-user-menu"><section id="requestMenuItems"><h2>Request</h2><a href="${RADMD_PATHS.patient}">Exam or Specialty Procedure<small>(Non-Cardiac Advanced Imaging, Sleep Assessment)</small></a><a href="/mock/help">Cardiovascular Services</a><a href="/mock/help">Genetic Testing</a><div class="radmd-search-menu"><h2>Search</h2><a href="/RadMD/AuthVerification/Search.aspx">Search for Request</a><a href="/RadMD/AuthVerification/Search.aspx">View All My Requests</a><form action="/RadMD/Common/Track.aspx"><label for="TrackingNumberTextBox">Tracking Number:</label><input id="TrackingNumberTextBox" name="TrackingNumberTextBox"><input id="SearchButton" name="SearchButton" type="submit" value="Search" class="b"><p><a href="/RadMD/AuthVerification/Search.aspx">Forgot Tracking Number?</a></p></form></div></section><section><h2>Resources and Tools</h2><a href="/mock/help">Clinical Guidelines</a><a href="/mock/help">Request access to Tax ID</a><h2>News and Updates</h2><div class="radmd-news"><strong>MOCKED environment</strong><p>This local portal uses fixture members, providers and authorizations. No request is sent to a health plan.</p><p>Use the exam request workflow to practice patient identification, provider selection and authorization review.</p><p>Use Search for Request to inspect the seeded authorizations and any requests submitted during this test session.</p></div></section></div>`;
}

/** Preserve the observed input ID/name contract while escaping retained form values. */
function input(id: string, values: Fields, attributes = '') {
  return `<input id="${id}" name="${id}" value="${esc(values[id])}" ${attributes}>`;
}

/** Render the observed numeric health-plan option values without the user's recent-history entry. */
function plans(selected: string) {
  return HEALTH_PLANS.map(
    (plan) =>
      `<option value="${esc(plan.value)}" ${plan.value === selected ? 'selected' : ''}>${esc(plan.text)}</option>`,
  ).join('');
}

/** Show the observed request-progress labels without pretending later pages were captured. */
export function radmdSidebar(selected?: PatientSelection) {
  const member = selected?.member;
  const summary = member
    ? `<dl><dt>Name:</dt><dd>${esc(member.first)} ${esc(member.last)}</dd><dt>DOB:</dt><dd>${esc(member.dob)}</dd><dt>ID:</dt><dd>${esc(member.id)}</dd><dt>Carrier:</dt><dd>${esc(selected.plan)}</dd></dl>`
    : '';
  return `<aside class="radmd-sidebar"><a href="${RADMD_PATHS.patient}">Patient</a>${summary}${['Physician', 'Exam(s)', 'Rendering Provider', 'Diagnosis', 'Q&A History'].map((label) => `<div>${label}</div>`).join('')}<p>If anything is missing or incorrect, please click a step header to correct the information</p></aside>`;
}

/** Recreate the first form's compact layout and actual WebForms field names. */
export function patientForm(error = '', values: Fields = {}) {
  return `<div class="radmd-exam">${radmdSidebar()}<form id="Form1" name="Form1" method="post" action="${RADMD_PATHS.patient}" class="radmd-patient"><h1>Request an Exam Step 1: Identify the Patient</h1><p class="radmd-instructions">This process will require clinical information. Before proceeding, make sure you have access to the patient's relevant medical records as upload may be required. All information in this MOCKED portal stays in the local test session.</p><div class="err" role="alert">${esc(error)}</div>${patientFields(values)}<div class="radmd-form-actions"><a href="${RADMD_PATHS.menu}" class="b">Back (Menu)</a> <a id="ContinueToStep2Button" href="#" class="b" onclick="event.preventDefault();document.getElementById('Form1').requestSubmit()">Save and Continue to Step 2</a></div></form></div>`;
}

/** Keep date-of-birth as three boxes, matching the observed live page. */
function birthDate(values: Fields) {
  return `<div class="dob-boxes">${input('PatientDobMonthTextBox', values, 'aria-label="Date of Birth month" maxlength="2" inputmode="numeric" required')} / ${input('PatientDobDayTextBox', values, 'aria-label="Date of Birth day" maxlength="2" inputmode="numeric" required')} / ${input('PatientDobYearTextBox', values, 'aria-label="Date of Birth year" maxlength="4" inputmode="numeric" required')}</div>`;
}

/** Preserve field labels and optional Member ID; only fixture records can advance. */
function patientFields(values: Fields) {
  return `<div class="radmd-patient-fields"><p class="required-key">Required Fields</p><div class="patient-names"><div><label for="PatientLastNameTextBox">* Last Name:</label>${input('PatientLastNameTextBox', values, 'placeholder="Requires first two letters" required')}</div><div><label for="PatientFirstNameTextBox">* First Name:</label>${input('PatientFirstNameTextBox', values, 'placeholder="Requires first letter" required')}</div></div><label>* Date of Birth:</label>${birthDate(values)}<label for="HealthPlanDropDownList">* Health Plan: <a href="/mock/help">Where are the other health plans</a></label><select id="HealthPlanDropDownList" name="HealthPlanDropDownList">${plans(values.HealthPlanDropDownList)}</select><label id="PatientIDLabel" for="PatientIdTextBox">Member ID:</label>${input('PatientIdTextBox', values, 'placeholder="Optional"')}</div>`;
}
