/**
 * Where the hosted mock portals live and how they sign in. Read from the
 * environment in one place: the hosted copy's password and authenticator seeds
 * are secrets set in the deployment, while the defaults are the published test
 * values a local copy of qa/portal-mocks answers to.
 */

/** The published mock password: works on a local mock, refused by the hosted one. */
const PUBLISHED_PASSWORD = 'Mock!Pass2026';

/** The mock Availity portal's address. */
export const AVAILITY_MOCK_URL = process.env.AVAILITY_MOCK_URL || 'http://availity.mock.localhost:4400';

/** The mock Carelon portal's address. */
/** The RadMD mock portal's address. */
export const RADMD_MOCK_URL = process.env.RADMD_MOCK_URL || 'http://radmd.mock.localhost:4400';
/** The address the RadMD mock account's emailed sign-in codes go to. */
export const RADMD_EMAIL = 'jordan@mock.test';
/** The Carelon mock portal's address. */
export const CARELON_MOCK_URL = process.env.CARELON_MOCK_URL || 'http://providerportal.mock.localhost:4400';

/** The password both mock logins use. */
export const MOCK_PASSWORD = process.env.DEMO_MOCK_PASSWORD || PUBLISHED_PASSWORD;

/** The mock Availity login's authenticator seed. */
export const AVAILITY_TOTP = process.env.DEMO_AVAILITY_TOTP || 'MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U';

/** The mock Carelon login's authenticator seed. */
export const CARELON_TOTP = process.env.DEMO_CARELON_TOTP || 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

/** How far ahead a demo's date of service is, in days. */
export const SERVICE_DAYS_AHEAD = 30;

/** Milliseconds in a day. */
export const MS_PER_DAY = 86_400_000;

/** Digits in a month or day as the portals write a date: 03/08. */
export const DATE_DIGITS = 2;

/** Demo runs kept for their admin to poll; the oldest is forgotten past this. */
export const MAX_DEMO_RUNS = 200;

/** The provider an Oya desktop browser reports: demos run only there, in a tab of their own. */
export const DESKTOP_PROVIDER = 'oya-desktop';
