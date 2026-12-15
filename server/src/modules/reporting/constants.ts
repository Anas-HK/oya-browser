/** Bounds on optional server check-ins and local connection accounting. */
import { MS_PER_HOUR, MS_PER_SECOND } from '../../platform/constants.ts';

const STARTUP_SECONDS = 30;
/** Give reconnecting browsers a short window before sampling a newly listening server. */
export const STARTUP_GRACE_MS = STARTUP_SECONDS * MS_PER_SECOND;
/** Daily reports follow UTC dates. */
export const DAY_LENGTH = 10;
/** Time between authenticated presence samples from the same process. */
const HOURS = 24;
const DAYS = 30;
/** Signed reports are measured on a daily interval. */
export const DAY_MS = HOURS * MS_PER_HOUR;
/** A verified desktop returning after a long absence must sign in again for attribution. */
export const PROOF_LIFETIME = DAYS * DAY_MS;
/** A reporting ticket cannot open any other sealed record. */
export const PROOF_SCOPE = 'local-mcp-usage-v1';
/** Entropy for the server-only credential. */
export const SECRET_BYTES = 32;
/** A feed cannot grow without bound. */
export const PAGE = 100;
/** Only explicitly enrolled deployments have a credential. */
export const registration = () => process.env.OYA_REPORTING_KEY?.trim();
/** The public receiver accepts only credentials from the registration workflow. */
export const KEY = /^oya_report_[A-Za-z0-9_-]{43}$/;
/** Only version and aggregate count can cross this boundary. */
export const MAX_BROWSERS = 1_000_000;
