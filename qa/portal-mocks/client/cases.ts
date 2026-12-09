// The three mock portals: where they are, their test logins, and one authorization request for each.
// Every person and number here is invented. The server's launcher page (http://localhost:4400) lists the same.
import { file } from '@oya-ai/browser';
import { fileURLToPath } from 'node:url';

/** Each portal gets its own profile holding its login. Its cloud browser runs as it. */
export const profileName = (portal: string) => `MOCKED ${portal}`;

/** The playbook run.ts saves and replay.ts plays. */
export const playbookName = (portal: string) => `mock-${portal}-authorization`;

/** Test endpoint on the portal server: wipes sessions and submitted requests. */
export const RESET_URL = 'http://localhost:4400/mock/reset';

/** The portals' email and text inbox, where verification codes land. */
export const INBOX_URL = 'http://localhost:4400/mock/inbox';

/**
 * Request values shared by every portal. The prompt reads them as {{placeholders}}.
 * Give every value the page shows, exactly as it shows it: the playbook turns a value into a
 * variable only when it matches one here, and keeps anything else as fixed text.
 */
const request = {
  organization: 'Pro Group',
  request_type: 'Outpatient Authorization',
  provider_npi: '9999999901',
  provider_name: 'Joe Smith, MD',
  facility_npi: '9999999902',
  facility_name: 'Allegent Imaging Center',
  service_category: 'Diagnostic Imaging',
  service_date: '10/23/2026',
  quantity: '1',
  pos: '49 - Independent clinic / imaging center',
  contact_name: 'Mock Operator',
  contact_phone: '202-555-0100',
  contact_fax: '202-555-0101',
  contact_email: 'operator@mock.test',
  performed: 'No',
  duration: 'More than 12 weeks',
  conservative: 'Yes',
  surgical: 'Yes',
  complication: 'No',
  prior: 'No',
  submit_authorized: 'yes',
  duplicate_decision: 'Proceed after reviewing the matching duplicate warning.',
};

export const PORTALS = {
  availity: {
    start: 'http://availity.mock.localhost:4400/',
    home: 'http://availity.mock.localhost:4400/public/apps/home/',
    login: { username: 'provider1', password: 'Mock!Pass2026', totp: 'MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U' },
    data: {
      ...request,
      patient_first: 'Anna',
      patient_last: 'Maria',
      patient_dob: '11/21/1975',
      member_id: 'W1234567890',
      payer: 'Aetna',
      cpt: '70450',
      cpt_text: 'CT head/brain without contrast',
      icd: 'R51.9',
      icd_text: 'Headache, unspecified',
    },
  },
  carelon: {
    start: 'http://providerportal.mock.localhost:4400/',
    home: 'http://providerportal.mock.localhost:4400/Home',
    login: { username: 'carelon1', password: 'Mock!Pass2026', totp: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' },
    data: {
      ...request,
      patient_first: 'Moe',
      patient_last: 'Kiswani',
      patient_dob: '03/08/1988',
      member_id: 'J123456',
      payer: 'Anthem Blue Cross Blue Shield of California',
      cpt: '70486',
      cpt_text: 'CT maxillofacial area without contrast',
      icd: 'J32.0',
      icd_text: 'Chronic maxillary sinusitis',
    },
  },
  radmd: {
    start: 'http://radmd.mock.localhost:4400/',
    home: 'http://radmd.mock.localhost:4400/RadMD/Main.aspx',
    // RadMD only emails its code: setup gives this profile your Gmail, and Oya reads emails with this subject.
    login: { username: 'radmd1', password: 'Mock!Pass2026', codeSubject: 'RadMD (mock) verification code' },
    data: {
      ...request,
      patient_first: 'Alia',
      patient_last: 'Kiswani',
      patient_dob: '07/02/1962',
      member_id: 'BSC1234567',
      payer: 'Blue Shield of California',
      cpt: '73721',
      cpt_text: 'MRI lower extremity joint without contrast',
      icd: 'M25.561',
      icd_text: 'Pain in right knee',
    },
  },
};

/**
 * Whether the agent reported success: a line starting with DONE and none starting with FAILED (bold or not).
 * Models often put a sentence before the verdict, so it is not required to come first.
 */
export const confirmed = (answer: string) => /^\s*[*_]*DONE\b/m.test(answer) && !/^\s*[*_]*FAILED\b/m.test(answer);

/** One portal: its name, URLs, test login and request values. */
export type Portal = ReturnType<typeof portalArg>;

/** The portal named on the command line: `node run.ts availity`. */
export function portalArg() {
  const name = process.argv[2];
  if (!name || !Object.hasOwn(PORTALS, name)) throw new Error('Name a portal: availity, carelon or radmd');
  return { name, ...PORTALS[name as keyof typeof PORTALS] };
}

/**
 * Everything the prompt and the playbook read for one request. `file()` carries a document the agent
 * uploads where the portal asks for one (Carelon's clinical documentation step); a replay uploads it too.
 */
export async function requestData(portal: Portal) {
  const clinicalNotes = fileURLToPath(new URL('files/clinical-notes.pdf', import.meta.url));
  return { ...portal.data, clinical_notes: await file(clinicalNotes) };
}
