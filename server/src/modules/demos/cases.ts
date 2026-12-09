/**
 * The demos an admin can start: one canned prior-authorization request per mock
 * portal, with the prompt filled on the server so a page cannot change what the
 * agent is told. Copied from qa/portal-mocks/client/cases.ts, which stays the
 * terminal demo's source; the product never imports from qa/.
 */
import { readFileSync } from 'node:fs';
import {
  AVAILITY_MOCK_URL,
  CARELON_MOCK_URL,
  RADMD_MOCK_URL,
  RADMD_EMAIL,
  MOCK_PASSWORD,
  AVAILITY_TOTP,
  CARELON_TOTP,
  SERVICE_DAYS_AHEAD,
  MS_PER_DAY,
  DATE_DIGITS,
} from './constants.ts';

/** A prompt shipped beside this file. */
const promptFile = (name: string) => readFileSync(new URL(`files/${name}`, import.meta.url), 'utf8');

/** The prior-auth agent's task, with {{placeholders}} for each request value. */
export const PROMPT = promptFile('prompt.txt');

/** The clinical notes the agent uploads where a portal asks for documentation, as the SDK's file() shapes it. */
const CLINICAL_NOTES = {
  file: 'clinical-notes.pdf',
  type: 'application/pdf',
  b64: readFileSync(new URL('files/clinical-notes.pdf', import.meta.url)).toString('base64'),
};

/** A mock portal login. */
export interface MockLogin {
  /** The portal username. */
  username: string;
  /** Its password. */
  password: string;
  /** Where its sign-in code comes from. */
  factor: TotpFactor | EmailFactor;
}

/** A sign-in code from an authenticator seed. */
export interface TotpFactor {
  /** The factor kind. */
  type: 'totp';
  /** The base32 seed. */
  secret: string;
}

/** A sign-in code read from a URL that serves the latest emailed message. */
export interface EmailFactor {
  /** The factor kind. */
  type: 'email';
  /** Where the code is read from. */
  url: string;
}

/** One demo: what the page shows, where it runs, its login and its request. */
export interface Demo {
  /** Shown on the card. */
  label: string;
  /** The one-line summary under the label. */
  summary: string;
  /** Where it starts; for a portal, its host is where the login is saved. */
  start: string;
  /** Whether it runs on a mock portal (invented data, safe to submit) rather than a live site. */
  mock: boolean;
  /** The agent's task. */
  prompt: string;
  /** The mock login the agent signs in with, never shown to the model; live-site demos have none. */
  login?: MockLogin;
  /** The request's values. */
  data: Record<string, string>;
}

/** Values every demo request shares. */
const REQUEST = {
  organization: 'Pro Group',
  request_type: 'Outpatient Authorization',
  provider_npi: '9999999901',
  provider_name: 'Joe Smith, MD',
  facility_npi: '9999999902',
  facility_name: 'Allegent Imaging Center',
  service_category: 'Diagnostic Imaging',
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

/** Where Oya reads the RadMD account's emailed code: the mock keeps the last message it sent each address. */
function radmdOutbox() {
  return `${RADMD_MOCK_URL}/mock/outbox?to=${encodeURIComponent(RADMD_EMAIL)}`;
}

/** A demo on a live public site: no login, and a prompt that stops short of buying or submitting anything. */
function liveDemo(label: string, summary: string, start: string, prompt: string): Demo {
  return { label, summary, start, mock: false, prompt: promptFile(prompt), data: {} };
}

/** The demos by id, the id the page and the route use. */
export const DEMOS: Record<string, Demo> = {
  availity: {
    label: 'Availity (mock)',
    summary: 'Outpatient imaging · Anna Maria · CPT 70450',
    start: `${AVAILITY_MOCK_URL}/`,
    mock: true,
    prompt: PROMPT,
    login: { username: 'provider1', password: MOCK_PASSWORD, factor: { type: 'totp', secret: AVAILITY_TOTP } },
    data: {
      ...REQUEST,
      ...{ patient_first: 'Anna', patient_last: 'Maria', patient_dob: '11/21/1975', member_id: 'W1234567890' },
      ...{ payer: 'Aetna', cpt: '70450', cpt_text: 'CT head/brain without contrast' },
      ...{ icd: 'R51.9', icd_text: 'Headache, unspecified' },
    },
  },
  carelon: {
    label: 'Carelon (mock)',
    summary: 'Sinus CT · Moe Kiswani · CPT 70486',
    start: `${CARELON_MOCK_URL}/`,
    mock: true,
    prompt: PROMPT,
    login: { username: 'carelon1', password: MOCK_PASSWORD, factor: { type: 'totp', secret: CARELON_TOTP } },
    data: {
      ...REQUEST,
      ...{ patient_first: 'Moe', patient_last: 'Kiswani', patient_dob: '03/08/1988', member_id: 'J123456' },
      ...{ payer: 'Anthem Blue Cross Blue Shield of California', cpt: '70486' },
      ...{ cpt_text: 'CT maxillofacial area without contrast', icd: 'J32.0', icd_text: 'Chronic maxillary sinusitis' },
    },
  },
  radmd: {
    label: 'RadMD (mock)',
    summary: 'Knee MRI · Alia Kiswani · CPT 73721',
    start: `${RADMD_MOCK_URL}/`,
    mock: true,
    prompt: PROMPT,
    login: { username: 'radmd1', password: MOCK_PASSWORD, factor: { type: 'email', url: radmdOutbox() } },
    data: {
      ...REQUEST,
      ...{ patient_first: 'Alia', patient_last: 'Kiswani', patient_dob: '07/02/1962', member_id: 'BSC1234567' },
      ...{ payer: 'Blue Shield of California', cpt: '73721', cpt_text: 'MRI lower extremity joint without contrast' },
      ...{ icd: 'M25.561', icd_text: 'Pain in right knee' },
    },
  },
  amazon: liveDemo(
    'Amazon',
    'Find Air Jordans and add a pair to the basket · stops before checkout',
    'https://www.amazon.com/',
    'amazon.txt',
  ),
  'bot-check': liveDemo(
    'Bot detectors',
    'Reads four bot detectors’ verdicts on this browser',
    'https://deviceandbrowserinfo.com/are_you_a_bot',
    'bot-check.txt',
  ),
  zillow: liveDemo('Zillow', 'Three cheapest 2-bed Austin condos under $400k', 'https://www.zillow.com/', 'zillow.txt'),
};

/** A service date a few weeks out, as the portals write dates: a past one reads wrong in a demo. */
export function serviceDate(now = Date.now()): string {
  const d = new Date(now + SERVICE_DAYS_AHEAD * MS_PER_DAY);
  const two = (n: number) => String(n).padStart(DATE_DIGITS, '0');
  return `${two(d.getUTCMonth() + 1)}/${two(d.getUTCDate())}/${d.getUTCFullYear()}`;
}

/** The run's values: for a portal, the request, where it starts, the date and the notes to upload. */
export function runData(demo: Demo, now = Date.now()) {
  if (!demo.login) return { ...demo.data, start: demo.start };
  const portal = demo.label.replace(' (mock)', '');
  return { ...demo.data, portal, start: demo.start, service_date: serviceDate(now), clinical_notes: CLINICAL_NOTES };
}
