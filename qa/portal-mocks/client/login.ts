// Saves a portal's login on its profile, for one site address: the username and password, and how to get
// the sign-in code (an authenticator seed, or your Gmail for RadMD). The Oya server keeps them sealed; the
// agent uses them without seeing them.
import type { Oya } from '@oya-ai/browser';
import type { Portal } from './cases.ts';

/** Your Gmail's read-only OAuth access (README, "Real Gmail"), or null when client/.env does not have it. */
function gmail() {
  const {
    GMAIL_CLIENT_ID: clientId,
    GMAIL_CLIENT_SECRET: clientSecret,
    GMAIL_REFRESH_TOKEN: refreshToken,
  } = process.env;
  return clientId && clientSecret && refreshToken
    ? { type: 'gmail' as const, clientId, clientSecret, refreshToken }
    : null;
}

/** Saves the login for `domain` and answers how the sign-in code will be found, for the log. */
export async function saveLogin(oya: Oya, profileId: string, portal: Pick<Portal, 'login'>, domain: string) {
  const { login } = portal;
  await oya.profiles.setCredentials(profileId, { domain, username: login.username, password: login.password });
  if ('totp' in login) {
    await oya.profiles.setMfa(profileId, { domain, type: 'totp', secret: login.totp });
    return 'login and authenticator';
  }
  const mailbox = gmail();
  if (!mailbox) return 'login only: its emailed code needs a person (README, "Real Gmail")';
  // `in:anywhere` so a mailbox filter that archives or trashes mail cannot hide the code.
  await oya.profiles.setMfa(profileId, { domain, ...mailbox, query: `in:anywhere subject:"${login.codeSubject}"` });
  return 'login and Gmail; Oya reads the emailed code';
}
