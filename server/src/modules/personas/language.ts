/**
 * A persona's language, laid over the device its seed generates. The seeded
 * device used to pick de-DE or ja-JP for some personas, and customers saw sites
 * in languages they never chose; now every persona speaks English unless one
 * was chosen, at creation or later in its settings.
 *
 * It is a layer, not a change to profile.ts, because desktops before 1.0.341
 * refuse any change to a persona's device, language included, and would never
 * come online again. They keep receiving the profile exactly as it was generated
 * (fingerprintFor's legacyLanguage), and pick the layer up once they update.
 */
import { LOCALE_CHOICES } from './devices.ts';
import { DEFAULT_LOCALE } from './constants.ts';
import type { PersonaPrefs } from './model.ts';

/** The language a persona speaks: set in its settings, else chosen at creation, else English. */
export function languageOf(prefs: PersonaPrefs | null | undefined): string {
  for (const tag of [prefs?.language, prefs?.locale]) if (tag && LOCALE_CHOICES.includes(tag)) return tag;
  return DEFAULT_LOCALE;
}

/**
 * The fingerprint speaking `locale`: its locale, navigator.language and the
 * languages every Oya engine sends as Accept-Language (the tag and its base).
 */
export function speaking(fp: any, locale: string) {
  const base = locale.split('-')[0];
  const languages = base === locale ? [locale] : [locale, base];
  return { ...fp, locale, navigator: { ...fp.navigator, language: locale, languages } };
}
