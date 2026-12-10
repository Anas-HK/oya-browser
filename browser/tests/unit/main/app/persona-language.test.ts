/**
 * Unit tests for persona-language: which server profiles differ from the live
 * one in their language alone, and so run as they started until a restart.
 */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { languageOnlyChange, StartedProfiles } from '../../../../src/main/app/persona-language.ts';

const LIVE = {
  id: 'p1',
  locale: 'en-GB',
  navigator: { platform: 'Win32', language: 'en-GB', languages: ['en-GB', 'en'] },
  timezone: 'Europe/London',
};
const ENGLISH = {
  ...LIVE,
  locale: 'en-US',
  navigator: { ...LIVE.navigator, language: 'en-US', languages: ['en-US', 'en'] },
};

it('counts a change of locale and navigator languages alone as a language change', () => {
  assert.equal(languageOnlyChange(LIVE, ENGLISH), true);
  assert.equal(new StartedProfiles().running(LIVE, ENGLISH), LIVE);
});

it('does not count the same profile, in any field order, as a change', () => {
  const reordered = { timezone: LIVE.timezone, navigator: LIVE.navigator, locale: LIVE.locale, id: LIVE.id };
  assert.equal(languageOnlyChange(LIVE, reordered), false);
});

it('does not count any other change, another persona, or no live persona', () => {
  assert.equal(languageOnlyChange(LIVE, { ...ENGLISH, timezone: 'Asia/Tokyo' }), false);
  assert.equal(
    languageOnlyChange(LIVE, { ...ENGLISH, navigator: { ...ENGLISH.navigator, platform: 'MacIntel' } }),
    false,
  );
  assert.equal(languageOnlyChange(LIVE, { ...ENGLISH, id: 'p2' }), false);
  assert.equal(languageOnlyChange(null, ENGLISH), false);
  assert.equal(new StartedProfiles().running(null, ENGLISH), ENGLISH);
});

it('compares with what the persona started with, not with the persona just left', () => {
  const started = new StartedProfiles();
  started.record(LIVE);
  const other = { ...LIVE, id: 'p2' };
  assert.equal(started.running(other, ENGLISH), LIVE);
});

it('keeps the first profile a persona started with for the life of the process', () => {
  const started = new StartedProfiles();
  started.record(LIVE);
  started.record(ENGLISH);
  assert.equal(started.running(null, ENGLISH), LIVE);
});
