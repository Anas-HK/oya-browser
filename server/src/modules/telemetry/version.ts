/**
 * The desktop app's version as a client reports it: in its auth message and
 * in a header on update checks. A client can send anything, so only a plain
 * release number is kept and everything else reads as unknown.
 */

/** What an unreported or malformed version reads as. */
export const UNKNOWN = 'unknown';
/** The header the app sends its version in when it checks for an update. */
export const VERSION_HEADER = 'x-oya-version';
/** A release number such as 1.0.115, optionally with a short pre-release tag. */
const RELEASE = /^\d{1,4}\.\d{1,4}\.\d{1,6}(-[0-9A-Za-z.]{1,20})?$/;

/** The reported version when it is a release number, else unknown. */
export const versionOf = (reported: unknown) => {
  const text = typeof reported === 'string' ? reported.trim() : '';
  return RELEASE.test(text) ? text : UNKNOWN;
};

/**
 * Whether a reported version is at least `floor`, comparing the release numbers only, so
 * 1.0.341-rc1 counts as 1.0.341. Unknown is never at least anything: a client that hides its
 * version gets the behaviour old clients can take.
 */
export function versionAtLeast(reported: string, floor: string): boolean {
  if (reported === UNKNOWN) return false;
  const [a, b] = [reported, floor].map((v) => v.split('-')[0].split('.').map(Number));
  const at = a.findIndex((n, i) => n !== b[i]);
  return at === -1 || a[at] > b[at];
}
