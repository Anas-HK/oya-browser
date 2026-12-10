/**
 * A profile's language: the picker both the new-profile form and the drawer use,
 * and the confirmation shown before a profile speaks anything but English, so
 * nobody is surprised when sites change language or ask them to sign in again.
 */
'use client';

import { Confirm } from '@/components/ui/dialog';
import { DEFAULT_LOCALE } from './constants';

/** "Japanese (Japan)" for "ja-JP"; the tag itself when the runtime does not know it. */
export function languageName(tag: string) {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language', languageDisplay: 'standard' }).of(tag) || tag;
  } catch {
    return tag;
  }
}

/** Whether sites would read this tag as English. */
export const isEnglish = (tag: string) => tag.split('-')[0] === 'en';

/** The choices with English first, so the default is the first thing a person sees. */
const ordered = (choices: string[]) => [DEFAULT_LOCALE, ...choices.filter((c) => c !== DEFAULT_LOCALE)];

/** The language select; English (US) is the default and is always offered. */
export function LanguageSelect(props: {
  /** The select's id, for its label. */
  id: string;
  /** The chosen tag. */
  value: string;
  /** Tags the server offers. */
  choices: string[];
  /** Locked while a save runs. */
  disabled?: boolean;
  /** Hears the new tag. */
  onPick: (tag: string) => void;
}) {
  return (
    <select
      id={props.id}
      className="field"
      value={props.value}
      disabled={props.disabled}
      onChange={(e) => props.onPick(e.target.value)}
    >
      {ordered(props.choices).map((tag) => (
        <option key={tag} value={tag}>
          {languageName(tag)}
          {tag === DEFAULT_LOCALE ? ', default' : ''}
        </option>
      ))}
    </select>
  );
}

/** The confirmation before a profile's language is set or changed. */
export function LanguageConfirm(props: {
  /** Whether it is showing. */
  open: boolean;
  /** The language about to be set. */
  tag: string;
  /** Whether the profile already exists, so sign-ins and running browsers are worth a word. */
  existing: boolean;
  /** Whether a save is running. */
  busy?: boolean;
  /** Cancels; nothing is saved. */
  onClose: () => void;
  /** Goes ahead. */
  onConfirm: () => void;
}) {
  const name = languageName(props.tag);
  return (
    <Confirm
      open={props.open}
      onClose={props.onClose}
      onConfirm={props.onConfirm}
      busy={props.busy}
      title={props.existing ? `Change this profile's language to ${name}?` : `Create this profile in ${name}?`}
      confirmLabel={props.existing ? 'Change language' : 'Create profile'}
      body={<LanguageConsequence name={name} existing={props.existing} />}
    />
  );
}

/** What changing the language does, in plain words. */
function LanguageConsequence({
  name,
  existing,
}: {
  /** The language's name. */ name: string;
  /** Whether it exists. */ existing: boolean;
}) {
  return (
    <>
      Sites will see {name} as this profile&apos;s language, and pages may show up in {name}.
      {existing &&
        ' Sites you are signed in to may notice the change and ask you to verify again. Cloud browsers use it from their next start; the desktop app switches after its next restart.'}
    </>
  );
}
