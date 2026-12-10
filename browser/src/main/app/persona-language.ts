/**
 * A persona's language is the one part of its device the server may change
 * after creation (the person sets it in the console). A live session's identity
 * is fixed (persona-session.ts refuses any change), so a change that touches
 * only the language is kept for the next launch instead of being refused: the
 * desktop stays online on the language it started with, and speaks the new one
 * after a restart. Anything else that changes is still refused.
 */
import { canonicalJson } from '../../shared/canonical-json.ts';
import type { FingerprintProfile } from './persona.ts';

/** The profile without the fields that say what language it speaks. */
function withoutLanguage(profile: FingerprintProfile): string {
  const { locale: _locale, navigator, ...rest } = profile as FingerprintProfile & Record<string, unknown>;
  const { language: _language, languages: _languages, ...device } = (navigator || {}) as Record<string, unknown>;
  return canonicalJson({ ...rest, navigator: device });
}

/** Whether `next` is the same persona as `current`, differing in its language and nothing else. */
export function languageOnlyChange(current: FingerprintProfile | null, next: FingerprintProfile): boolean {
  if (!current || current.id !== next.id) return false;
  return canonicalJson(current) !== canonicalJson(next) && withoutLanguage(current) === withoutLanguage(next);
}

/**
 * The profile each persona's partition was first set up with in this process. A partition's
 * identity is fixed once set up, so after switching to another persona and back, a changed
 * language is compared with what that partition runs, not with the persona just left.
 */
export class StartedProfiles {
  /** Persona id -> the profile its partition runs. */
  private readonly byId = new Map<string, FingerprintProfile>();

  /** What to run as now: what the partition runs when only the language changed, else the server's profile. */
  running(current: FingerprintProfile | null, next: FingerprintProfile): FingerprintProfile {
    const live = this.byId.get(next.id) ?? current;
    return live && languageOnlyChange(live, next) ? live : next;
  }

  /** Notes a profile its partition was set up with; the first one stands for the life of the process. */
  record(profile: FingerprintProfile): void {
    if (!this.byId.has(profile.id)) this.byId.set(profile.id, profile);
  }
}
