/** Typed portal implementation; fixture behavior remains local. */
import type { Fields, PatientSelection, Physician } from '../../types/index.ts';
/** Observed RadMD physician-search controls with synthetic local search results. */
import { esc } from '../../core/index.ts';
import { PROVIDERS } from '../../fixtures/index.ts';
import { RADMD_PATHS, radmdSidebar } from './verified.ts';

/** Fixture physician directory; values are independent of the authenticated account. */
const PHYSICIANS = PROVIDERS.filter((provider) => provider.kind === 'provider').map((provider) => ({
  ...provider,
  address: '100 Mock Avenue',
  zip: '20001',
  phone: '2025550102',
  taxId: '000000000',
  specialty: 'Mock ordering physician',
}));
/** Labels and IDs were observed on Physician.aspx; field values were excluded. */
const FIELDS = [
  ['Last Name:', 'PhysicianLastNameTextBox', 'Requires two letters'],
  ['Address:', 'AddressNameTextBox', 'Requires three characters'],
  ['First Name:', 'PhysicianFirstNameTextBox', 'Requires two letters'],
  ['Zip:', 'PhysicianZipTextBox', 'Must be five digits'],
  ['Phone:', 'PhoneTextBox', ''],
  ['Provider ID:', 'PhysicianIdTextBox', ''],
  ['NPI:', 'PhysicianNpiTextBox', 'Must be ten digits'],
  ['Tax ID:', 'TaxIdTextBox', 'Requires nine digits'],
];

/** Find a fixture physician by the mock record identifier used in result links. */
export const physicianOf = (id: string) => PHYSICIANS.find((provider) => provider.npi === id);

/** Require each supplied search criterion to match its fixture directory value. */
function physicianMatches(provider: Physician, fields: Fields) {
  const values = [
    provider.name.split(' ').slice(1).join(' '),
    provider.address,
    provider.name.split(' ')[0],
    provider.zip,
    provider.phone,
    provider.npi,
    provider.npi,
    provider.taxId,
  ];
  return FIELDS.every(
    ([, id], index) => !fields[id] || values[index].toLowerCase().includes(String(fields[id]).trim().toLowerCase()),
  );
}

/** Display no directory data until a nonempty search is submitted. */
export function findPhysicians(fields: Fields) {
  if (!FIELDS.some(([, id]) => String(fields[id] || '').trim())) return [];
  return PHYSICIANS.filter((provider) => physicianMatches(provider, fields));
}

/** Preserve the observed two-column ordering and exact input IDs/names. */
function searchFields(fields: Fields) {
  return FIELDS.map(
    ([label, id, placeholder]) =>
      `<div><label for="${id}">${label}</label><input id="${id}" name="${id}" placeholder="${placeholder}" value="${esc(fields[id])}"></div>`,
  ).join('');
}

/** Result links use the observed setphys query parameter with local fixture identifiers. */
function searchResults(results: Physician[] | undefined) {
  if (!results) return '';
  if (!results.length) return '<p role="status">No matching physicians found.</p>';
  const rows = results
    .map(
      (provider) =>
        `<tr><td><a href="${RADMD_PATHS.physician}?setphys=${provider.npi}">${esc(provider.name)}</a></td><td>${esc(provider.specialty)}</td><td>${esc(provider.address)}</td><td>${esc(provider.phone)}</td><td>NPI: ${provider.npi}</td></tr>`,
    )
    .join('');
  return `<table class="physician-results"><thead><tr><th>Name ▼</th><th>Specialty</th><th>Address</th><th>Phone</th><th>Identifiers</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/** Recreate the observed search screen using only the selected mock patient's summary. */
export function physicianForm(selected: PatientSelection, fields: Fields = {}, results: Physician[], error = '') {
  return `<div class="radmd-exam">${radmdSidebar(selected)}<main class="radmd-physician"><h1>Request an Exam Step 2: Identify the Physician</h1><p>If this request is for an emergency procedure, please be advised that emergency procedures in hospital emergency rooms are not part of this program. If the procedure has already occurred, please call the Evolent Call Center.</p><h2>Search Physicians</h2><p class="search-hint">Enter at least one search term. To narrow results, enter additional criteria.</p><form id="Form1" name="Form1" method="post" action="${RADMD_PATHS.physician}"><div class="physician-fields">${searchFields(fields)}</div><div class="physician-search-action"><input id="SearchButton" name="SearchButton" type="submit" value="Search" class="b"></div></form><p class="err" role="alert">${esc(error)}</p>${searchResults(results)}<a id="BackLinkbutton" href="${RADMD_PATHS.patient}" class="b">Back (Step 1)</a></main></div>`;
}
