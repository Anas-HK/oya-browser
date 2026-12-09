/** Typed portal implementation; fixture behavior remains local. */
/** Shared settings for mock-only diagnostics and browser checks. */
export const Status = { OK: 200, REDIRECT: 302, FORBIDDEN: 403, NOT_FOUND: 404, SERVER_ERROR: 500 };
/** Local stylesheet and image files are served only from this explicit allowlist. */
export const ASSET_TYPES: Record<string, string> = {
  '.css': 'text/css',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
};
/** Viewport used to compare the public reference pages with the mocks. */
export const VIEWPORT = { width: 1440, height: 1000 };
/** Maximum time to wait for browser navigation or a local server to become ready. */
export const TIMEOUT_MS = 30000;

/** Bound the wait for the optional email inbox. */
export const MAIL_TIMEOUT_MS = 5000;

/** Authenticator time step in milliseconds. */
export const TOTP_STEP_MS = 30000;

/** Human-readable generated artifact indentation. */
export const JSON_INDENT = 2;

/** Skip the node executable and script name. */
export const CLI_ARGUMENT_OFFSET = 2;

/** Maximum wrong-password attempts before fixture lockout. */
export const PASSWORD_ATTEMPTS = 5;

/** Default idle fixture session lifetime. */
export const DEFAULT_SESSION_MINUTES = 30;

/** Default loopback listener port. */
export const DEFAULT_PORT = 4400;

/** RFC 6238 counter encoding width. */
export const TOTP_COUNTER_BYTES = 8;

/** RFC 4226 dynamic truncation offset mask. */
export const TOTP_OFFSET_MASK = 15;

/** RFC 4226 positive 31-bit value mask. */
export const TOTP_VALUE_MASK = 2147483647;

/** Six-digit code range. */
export const OTP_MODULUS = 1000000;

/** Width of verification codes and fixture references. */
export const OTP_DIGITS = 6;

/** Lifetime of a delivered verification code. */
export const EMAIL_CODE_TTL_MS = 600000;

/** Numeric radix for decoded binary secret chunks. */
export const BINARY_RADIX = 2;

/** Number of bits represented by each base32 character. */
export const BASE32_BITS = 5;

/** Convert configured minutes to expiry timestamps. */
export const MINUTE_MS = 60000;

/** Entropy for fixture session and login tokens. */
export const SESSION_TOKEN_BYTES = 16;

/** Visible suffix of a masked fixture phone. */
export const MASKED_PHONE_SUFFIX = 4;

/** First generated Availity fixture reference. */
export const AVAILITY_REFERENCE_BASE = 4600;

/** Entropy for one-time fixture handoff tokens. */
export const SSO_TOKEN_BYTES = 12;

/** Default session expiry warning window. */
export const DEFAULT_WARNING_SECONDS = 120;

/** Convert seconds to milliseconds. */
export const SECOND_MS = 1000;

/** First generated Carelon fixture reference. */
export const CARELON_REFERENCE_BASE = 88130000;

/** Zero-padded month and day width. */
export const DATE_PART_WIDTH = 2;

/** First generated RadMD fixture reference. */
export const RADMD_REFERENCE_BASE = 7800;
