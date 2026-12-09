// The profile each mock portal runs as: one per portal, an English-speaking US device, so the portals render
// in English. A profile's device is fixed for its life, so one created before this (whose seed picked
// another language) is renamed out of the way, never changed or deleted, and a new one takes its name.
import type { Oya, PersonaInfo } from '@oya-ai/browser';
import { profileName } from './cases.ts';

/** The device every portal profile is created as: US English in a US timezone. */
export const PORTAL_PREFS = { locale: 'en-US', timezone: 'America/New_York' } as const;

/** Whether a profile's device speaks English, as the portals' demo expects. */
const english = (profile: PersonaInfo) => profile.fingerprint.locale.startsWith('en');

/**
 * The portal's English profile and whether this call created it. An older profile with that name in
 * another language keeps its logins under a new name, so nothing is lost and the demo stops using it.
 */
export async function portalProfile(oya: Oya, portal: string): Promise<{ profile: PersonaInfo; created: boolean }> {
  const name = profileName(portal);
  const found = (await oya.profiles.list()).find((p) => p.name === name);
  if (found && english(found)) return { profile: found, created: false };
  if (found) await retire(oya, found);
  return { profile: await oya.profiles.create({ name, prefs: PORTAL_PREFS }), created: true };
}

/** Renames a non-English portal profile so its name is free for the English one. */
async function retire(oya: Oya, profile: PersonaInfo) {
  const retired = `${profile.name} (retired, ${profile.fingerprint.locale})`;
  await oya.profiles.update(profile.id, { name: retired });
  console.log(`Renamed the profile "${profile.name}" to "${retired}": its device is not English.`);
}
