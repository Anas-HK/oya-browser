/** Every server setting read from the environment, in one place. Delivery credentials live in messaging/config.ts. */
import type { Portal } from '../types/index.ts';

/** Wrong passwords before an account locks. */
export const MAX_FAILS = 5;

/** Minutes a locked account stays locked (`MOCK_LOCKOUT_MIN`, default 15), so strangers cannot lock a demo out for good. */
export const LOCKOUT_MIN = Number(process.env.MOCK_LOCKOUT_MIN) || 15;

/**
 * Whether this copy is on the internet (`MOCK_HOSTED=1`): the test endpoints, the launcher and RadMD are off,
 * and nothing is indexed. Look-alike payer pages that a search engine finds read as phishing.
 */
export const HOSTED = process.env.MOCK_HOSTED === '1';

/** Portals a hosted copy serves: RadMD's code goes through email, which a hosted demo does not have. */
export const HOSTED_PORTALS: readonly Portal[] = ['availity', 'carelon', 'radmd'];

/** The password every account uses (`MOCK_PASSWORD`). A hosted copy sets its own, so the published one fails there. */
export const PASSWORD = process.env.MOCK_PASSWORD || 'Mock!Pass2026';

/** Authenticator seeds (`MOCK_AVAILITY_TOTP`, `MOCK_CARELON_TOTP`). A hosted copy sets its own. */
export const TOTP_SEEDS = {
  availity: process.env.MOCK_AVAILITY_TOTP || 'MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U',
  carelon: process.env.MOCK_CARELON_TOTP || 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
};

/** Minutes a signed-in session lasts without activity (`MOCK_SESSION_MIN`, default 30). */
export const SESSION_MIN = Number(process.env.MOCK_SESSION_MIN) || 30;

/** Seconds on a signed-in Carelon page before its timeout warning (`MOCK_TIMEOUT_WARN_S`, default 120). */
export const TIMEOUT_WARNING_SECONDS = Number(process.env.MOCK_TIMEOUT_WARN_S) || 120;

/** Port the server listens on (`MOCK_PORT`, default 4400). */
export const PORT = Number(process.env.MOCK_PORT) || 4400;

/** Interface to listen on (`MOCK_BIND`). Loopback unless Docker needs every interface. */
export const BIND = process.env.MOCK_BIND || '127.0.0.1';

/** Local email inbox (Mailpit) that receives verification emails (`MOCK_MAIL_URL`), if any. */
export const MAIL_URL = process.env.MOCK_MAIL_URL || '';

/** Each portal's origin. Overridable so a deployed mock never links to the wrong machine. */
export const ORIGINS = {
  availity: process.env.AVAILITY_MOCK_URL || `http://availity.mock.localhost:${PORT}`,
  radmd: process.env.RADMD_MOCK_URL || `http://radmd.mock.localhost:${PORT}`,
  carelon: process.env.CARELON_MOCK_URL || `http://providerportal.mock.localhost:${PORT}`,
} satisfies Record<Portal, string>;

/** Each portal's host name, which is how the server tells the portals apart. */
export const HOSTS = Object.fromEntries(
  Object.entries(ORIGINS).map(([key, value]) => [key, new URL(value).hostname]),
) as Record<Portal, string>;

/** A portal's origin without a trailing slash, for links and hand-offs. */
export const origin = (portal: Portal) => ORIGINS[portal].replace(/\/$/, '');

/** Enable only behind an ingress that overwrites X-Real-IP and owns the service's incoming traffic. */
export const TRUST_INGRESS_IP = process.env.MOCK_TRUST_INGRESS_IP === '1';
