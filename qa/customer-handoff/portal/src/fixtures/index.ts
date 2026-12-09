/** Typed portal implementation; fixture behavior remains local. */
import type { Account, Authorization, Portal } from '../types/index.ts';
/**
 * The mock portals' fixed world: test accounts, members, providers, codes and the
 * authorizations already on file. Every person and number here is invented. The
 * first member matches qa/availity-preauth/cases.json PA-001, so that harness runs
 * against the mocks unchanged.
 */

import { DELIVERY } from '../config/delivery.ts';

/** Shared password for every mock account. */
export const PASSWORD = 'Mock!Pass2026';

/**
 * One account per portal. `totp` is the base32 seed an authenticator app would
 * scan; `email` is where emailed codes land (read them at /mock/outbox?to=).
 */
export const ACCOUNTS: Record<Portal, Account[]> = {
  availity: [
    {
      user: 'provider1',
      name: 'Dana Reyes',
      totp: 'MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U',
      phone: '+12025550101',
      email: 'dana@mock.test',
    },
    { user: 'provider2', name: 'Sam Ortiz', phone: '+12025550102', email: 'sam@mock.test' }, // email code only
  ],
  radmd: [{ user: 'radmd1', name: 'Jordan Lee', phone: '+12025550103', email: 'jordan@mock.test' }],
  carelon: [
    {
      user: 'carelon1',
      name: 'Priya Shah',
      totp: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
      phone: '+12025550104',
      email: 'priya@mock.test',
    },
  ],
};

/** Real delivery destinations replace only fixture contact details when explicitly enabled. */
for (const account of Object.values(ACCOUNTS).flat()) {
  if (DELIVERY.email === 'gmail' && DELIVERY.emailTo) account.email = DELIVERY.emailTo;
  if (DELIVERY.sms === 'twilio' && DELIVERY.smsTo) account.phone = DELIVERY.smsTo;
}

/** Organizations an Availity user can act for. */
export const ORGS = ['ProHealth Imaging Group', 'Allegent Medical Partners'];

/** Health plans, and which of them hand imaging to a delegated vendor. */
export const PAYERS: { name: string; vendor: Portal | null }[] = [
  { name: 'Anthem Blue Cross Blue Shield of California', vendor: 'carelon' },
  { name: 'Aetna', vendor: null },
  { name: 'UnitedHealthcare', vendor: null },
  { name: 'Blue Shield of California', vendor: 'radmd' },
];

/** Members, searchable by id + date of birth + name. */
export const MEMBERS = [
  {
    id: 'JQU197A78052',
    first: 'Allan',
    last: 'Cutler',
    dob: '03/08/1988',
    plan: 'Anthem Blue Cross Blue Shield of California',
    group: 'PPO 2000',
  },
  {
    id: 'W284519733',
    first: 'Maria',
    last: 'Lindqvist',
    dob: '11/21/1975',
    plan: 'Aetna',
    group: 'Open Access Select',
  },
  {
    id: 'BSC77310045',
    first: 'Kenji',
    last: 'Arai',
    dob: '07/02/1962',
    plan: 'Blue Shield of California',
    group: 'Trio HMO',
  },
];

/** Providers and facilities, found by NPI or name in the typeaheads. */
export const PROVIDERS = [
  { npi: '1376589085', name: 'Charles Smith, MD', kind: 'provider', network: 'In Network' },
  { npi: '1629071234', name: 'Charlotte Smithers, DO', kind: 'provider', network: 'In Network' },
  { npi: '1902837465', name: 'Ramon Castillo, MD', kind: 'provider', network: 'Out of Network' },
  { npi: '1417975483', name: 'Allegent Imaging Center', kind: 'facility', network: 'In Network' },
  { npi: '1538264901', name: 'Allegent Regional Hospital', kind: 'facility', network: 'In Network' },
];

/** Procedure codes; `imaging` ones ask for a category and can route to a vendor. */
export const CPTS = [
  { code: '70486', text: 'CT maxillofacial area without contrast', imaging: true },
  { code: '70450', text: 'CT head/brain without contrast', imaging: true },
  { code: '72148', text: 'MRI lumbar spine without contrast', imaging: true },
  { code: '73721', text: 'MRI lower extremity joint without contrast', imaging: true },
  { code: '99213', text: 'Office visit, established patient, 20-29 min', imaging: false },
];

/** Diagnosis codes for the ICD search box. */
export const ICDS = [
  { code: 'J32.0', text: 'Chronic maxillary sinusitis' },
  { code: 'J32.9', text: 'Chronic sinusitis, unspecified' },
  { code: 'M54.50', text: 'Low back pain, unspecified' },
  { code: 'M25.561', text: 'Pain in right knee' },
  { code: 'R51.9', text: 'Headache, unspecified' },
];

/** A long clinical narrative, so a summary has something real to condense. */
const SINUS_NOTES = `Patient is a 38-year-old male presenting with facial pressure, purulent nasal discharge and nasal obstruction for approximately 16 weeks. Symptoms began after an upper respiratory infection in early summer and have not resolved. He completed a 10-day course of amoxicillin-clavulanate followed by a 21-day course of doxycycline, with only partial and temporary improvement. He has used fluticasone nasal spray twice daily and saline irrigation for over 12 weeks. Nasal endoscopy on 09/12 showed mucopurulent drainage from the left middle meatus and edematous mucosa. No visual changes, periorbital swelling or neurological symptoms. No prior sinus surgery. ENT is considering functional endoscopic sinus surgery and requests CT of the maxillofacial area without contrast for surgical planning.`;

const SPINE_NOTES = `Patient is a 49-year-old female with low back pain radiating to the left leg below the knee for 9 weeks, with numbness in the L5 distribution. Six weeks of physical therapy (12 sessions documented) and NSAIDs have not improved symptoms. Straight-leg raise is positive on the left at 40 degrees; extensor hallucis longus strength is 4/5 on the left. No bowel or bladder dysfunction, no saddle anesthesia, no fever or history of cancer. Requesting MRI lumbar spine without contrast to evaluate for disc herniation prior to epidural steroid injection referral.`;

/** Authorizations already on file, for inquiry and status pages to summarize. */
export const AUTHS: Authorization[] = [
  {
    ref: 'AUT-2026-004417',
    portal: 'availity',
    member: 'JQU197A78052',
    payer: 'Anthem Blue Cross Blue Shield of California',
    cpt: '70486',
    icd: 'J32.0',
    provider: '1376589085',
    facility: '1417975483',
    from: '09/29/2026',
    to: '12/28/2026',
    status: 'Approved',
    vendorRef: 'CMB-88120457',
    history: [
      ['09/22/2026 10:14', 'Submitted', 'Request received via Availity'],
      ['09/22/2026 10:15', 'Routed', 'Delegated to Carelon Medical Benefits Management'],
      ['09/23/2026 16:40', 'Approved', 'Meets clinical criteria: sinus imaging, surgical planning'],
    ],
    notes: SINUS_NOTES,
    letter: `Dear Provider, this letter confirms that the request for CT maxillofacial area without contrast (CPT 70486) for member Allan Cutler has been APPROVED under authorization AUT-2026-004417. The approval is valid for dates of service 09/29/2026 through 12/28/2026 at Allegent Imaging Center (NPI 1417975483), one unit. The determination was based on documentation of chronic rhinosinusitis symptoms beyond 12 weeks, failure of two courses of antibiotics and more than 12 weeks of intranasal corticosteroids, and a documented plan for endoscopic sinus surgery. Approval is not a guarantee of payment; benefits are subject to eligibility on the date of service. Questions may be directed to the utilization management line on the back of the member ID card.`,
  },
  {
    ref: 'AUT-2026-004588',
    portal: 'availity',
    member: 'W284519733',
    payer: 'Aetna',
    cpt: '72148',
    icd: 'M54.50',
    provider: '1629071234',
    facility: '1538264901',
    from: '10/06/2026',
    to: '11/05/2026',
    status: 'Pended - Clinical Review',
    vendorRef: null,
    history: [
      ['09/24/2026 08:02', 'Submitted', 'Request received'],
      ['09/24/2026 08:03', 'Pended', 'Additional clinical information requested: PT notes'],
    ],
    notes: SPINE_NOTES,
    letter: `Dear Provider, the request for MRI lumbar spine without contrast (CPT 72148) for member Maria Lindqvist is PENDED for clinical review. To complete the review, please fax physical therapy progress notes covering at least six weeks of treatment and the most recent neurological examination to the number on file within 14 calendar days. If the information is not received, the request may be denied for lack of information. A peer-to-peer discussion may be requested by the ordering provider at any time before the determination.`,
  },
  {
    ref: 'AUT-2026-003902',
    portal: 'availity',
    member: 'JQU197A78052',
    payer: 'Anthem Blue Cross Blue Shield of California',
    cpt: '70450',
    icd: 'R51.9',
    provider: '1376589085',
    facility: '1417975483',
    from: '07/14/2026',
    to: '08/13/2026',
    status: 'Denied',
    vendorRef: 'CMB-87002211',
    history: [
      ['07/10/2026 13:30', 'Submitted', 'Request received'],
      ['07/12/2026 09:12', 'Denied', 'Does not meet criteria: no red-flag features documented'],
    ],
    notes: `Patient reports intermittent frontal headaches for three weeks, relieved by acetaminophen. Neurological exam normal. No trauma, no thunderclap onset, no papilledema, no focal deficits. Requesting CT head for reassurance.`,
    letter: `Dear Provider, the request for CT head without contrast (CPT 70450) for member Allan Cutler has been DENIED. Imaging for headache is supported when red-flag features are present, such as sudden severe onset, focal neurological deficit, papilledema, new headache after age 50, or immunosuppression. None were documented. The ordering provider may request a peer-to-peer review within 14 days, or submit an appeal within 180 days of this notice.`,
  },
  {
    ref: 'RAD-7741-2026',
    portal: 'radmd',
    member: 'BSC77310045',
    payer: 'Blue Shield of California',
    cpt: '73721',
    icd: 'M25.561',
    provider: '1902837465',
    facility: '1417975483',
    from: '10/01/2026',
    to: '10/31/2026',
    status: 'In Review',
    vendorRef: null,
    history: [
      ['09/25/2026 11:00', 'Submitted', 'Request received via RadMD'],
      ['09/25/2026 11:05', 'In Review', 'Assigned to physician reviewer'],
    ],
    notes: `Patient is a 64-year-old male with right knee pain for 10 weeks after a twisting injury, mechanical locking and a positive McMurray test. X-rays show mild degenerative change without fracture. Four weeks of home exercise and NSAIDs without relief. Requesting MRI right knee to evaluate for meniscal tear before orthopedic referral.`,
    letter: `The request is under review by an Evolent physician reviewer. A determination is expected within 2 business days. No action is needed unless additional information is requested.`,
  },
  {
    ref: 'CMB-88120457',
    portal: 'carelon',
    member: 'JQU197A78052',
    payer: 'Anthem Blue Cross Blue Shield of California',
    cpt: '70486',
    icd: 'J32.0',
    provider: '1376589085',
    facility: '1417975483',
    from: '09/29/2026',
    to: '12/28/2026',
    status: 'Approved',
    vendorRef: 'AUT-2026-004417',
    history: [
      ['09/22/2026 10:15', 'Order received', 'Handed over from Availity'],
      ['09/22/2026 10:31', 'Clinical questions completed', ''],
      ['09/23/2026 16:40', 'Approved', 'Guideline: Imaging of the Paranasal Sinuses, section 2.1'],
    ],
    notes: SINUS_NOTES,
    letter: `Order CMB-88120457 is APPROVED. Clinical questions confirmed symptoms for more than 12 weeks, completed maximal medical therapy and a surgical planning indication, which satisfies the paranasal sinus imaging guideline. Valid 09/29/2026 to 12/28/2026, one unit, at Allegent Imaging Center.`,
  },
];
