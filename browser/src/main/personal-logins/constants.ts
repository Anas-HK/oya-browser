/** Bound local state and native operations even when the session file is corrupt or a frame hangs. */
export const LOGIN_DIRECTORY = 'personal-logins';
/** Reject unknown vault versions to preserve data during downgrades. */
export const LOGIN_REVISION = 1;
/** Bound synchronous decryption and UI work. */
export const MAX_LOGINS = 500;
/** Account names may contain a full email address. */
export const MAX_USERNAME = 320;
/** Bound even generated passphrases. */
export const MAX_PASSWORD = 4096;
/** Keep a full origin legible in the trusted prompt. */
export const MAX_SITE = 512;
/** Reject oversized files before decrypting them. */
export const MAX_FILE_BYTES = 16_777_216;
/** Expire an unclaimed preload message promptly. */
export const FILL_TIMEOUT_MS = 5000;
/** Forget inactive settings views and their drafts. */
export const EDIT_TIMEOUT_MS = 180_000;
/** Discard an unanswered manual save suggestion. */
export const OFFER_TIMEOUT_MS = 30_000;
/** Exclude delayed redirects unrelated to the last input. */
export const SIGNIN_GESTURE_MS = 5000;
/** Restrict manual suggestions to recognizable sign-in routes. */
export const SIGNIN_ROUTE = /\/(?:login|log-in|signin|sign-in|sign_in|log_in)(?:\/|$)/i;
/** Newly created vault directories are owner-only before the first write. */
export const VAULT_MODE = 0o700;
/** An exposed form must not be readable through desktop automation or a new recording. */
export const AUTOMATION_PAUSED = 'Finish signing in or reload the filled tab before starting automation or recording.';
/** A fresh AES-256 key is wrapped by the system keychain on every write. */
export const DATA_KEY_BYTES = 32;
/** GCM's standard nonce size. */
export const NONCE_BYTES = 12;
/** Authenticate the full encrypted payload before attempting to parse it. */
export const TAG_BYTES = 16;
/** Size of the unsigned length that precedes the OS-wrapped key. */
export const LENGTH_BYTES = 4;
