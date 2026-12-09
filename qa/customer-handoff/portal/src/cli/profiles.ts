/** Provision isolated mock identities with the official Oya SDK. */
import type { Oya, PersonaInfo } from '@oya-ai/browser';
import { ORIGINS } from '../core/index.ts';
import { ACCOUNTS, PASSWORD } from '../fixtures/index.ts';
import type { Portal } from '../types/index.ts';
import { PROFILE_NAMES } from './config.ts';
/** Reuse only an unambiguous profile with the requested fixture name. */
export async function profileFor(oya: Oya, portal: Portal): Promise<PersonaInfo> {
  const name = PROFILE_NAMES[portal],
    matches = (await oya.profiles.list()).filter((profile) => profile.name === name);
  if (matches.length > 1) throw new Error(`Duplicate profile: ${name}`);
  return matches[0] || oya.profiles.create({ name, maxConcurrent: 1 });
}
/** Store a mock login and supported authenticator factor on one isolated profile. */
async function configure(oya: Oya, portal: Portal): Promise<void> {
  const profile = await profileFor(oya, portal),
    account = ACCOUNTS[portal][0],
    domain = new URL(ORIGINS[portal]).hostname;
  await oya.profiles.setCredentials(profile.id, { domain, username: account.user, password: PASSWORD });
  if (account.totp) await oya.profiles.setMfa(profile.id, { domain, type: 'totp', secret: account.totp });
  console.log(JSON.stringify({ portal, profile: profile.name, id: profile.id }));
}
/** Create all required server-side profiles without starting or selecting another user's browser. */
export async function setup(oya: Oya): Promise<void> {
  for (const portal of Object.keys(PROFILE_NAMES) as Portal[]) await configure(oya, portal);
}
/** Require an explicit desktop connection with the matching profile. */
export async function selectedBrowser(oya: Oya, portal: Portal) {
  const id = process.env[`${portal.toUpperCase()}_BROWSER_ID`] || process.env.BROWSER_ID;
  if (!id) throw new Error(`Set ${portal.toUpperCase()}_BROWSER_ID to your own desktop connection`);
  const browser = (await oya.browser.list()).find((item) => item.id === id);
  if (!browser) throw new Error('Selected desktop is not connected');
  if (!browser.persona) throw new Error('Selected browser has no profile');
  const profile = await oya.profiles.get(browser.persona);
  if (profile.name !== PROFILE_NAMES[portal]) throw new Error(`Select ${PROFILE_NAMES[portal]} on YOUR desktop`);
  return oya.browser.get(id);
}
