/** Numbers used in more than one module. A number used in one place lives next to it. */
/** HTTP statuses the server sends. */
export const Status = {
  OK: 200,
  REDIRECT: 302,
  FORBIDDEN: 403,
  CONFLICT: 409,
  NOT_FOUND: 404,
  TOO_LARGE: 413,
  TOO_MANY: 429,
  SERVER_ERROR: 500,
};

/** Authenticator code lifetime, in milliseconds (RFC 6238's 30 seconds). */
export const TOTP_STEP_MS = 30_000;

/** Random bytes in a session id. */
export const SESSION_TOKEN_BYTES = 16;

/** How many trailing digits of a phone number a portal shows. */
export const MASKED_PHONE_SUFFIX = 4;

/** Width of a zero-padded month or day. */
export const DATE_PART_WIDTH = 2;
/** Largest request body read, in bytes: a portal form is a few KB, and an uncapped body lets anyone fill the memory. */
export const MAX_BODY_BYTES = 64 * 1024;
/** Sessions kept at once; past this, expired ones are swept, then the oldest dropped. */
export const MAX_SESSIONS = 10_000;
/** Longest username a sign-in form accepts. */
export const MAX_USERNAME = 64;

/** Hosted training fixtures accept small fictional attachments. */
export const MAX_UPLOAD_BYTES = 1024 * 1024;
/** Active workspaces fit inside the fixture server's memory budget. */
export const MAX_TRAINING_SESSIONS = 256;
/** One network peer can start several demos before its short burst limit applies. */
export const TRAINING_STARTS_PER_MINUTE = 24;
/** The width of the fixture start window in milliseconds. */
export const MINUTE_MS = 60_000;
