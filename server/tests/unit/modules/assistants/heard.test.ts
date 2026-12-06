/** A turn's text once its voice note or photo is read, and every way that read can fall back. */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ownDataDir } from '../../support/data-dir.ts';
ownDataDir();
const { heard } = await import('../../../../src/modules/assistants/heard.ts');
const { pack } = await import('../../../../src/modules/assistants/records.ts');
const { MARKER } = await import('../../../../src/modules/assistants/whatsapp/media.ts');
const { VOICE_PROMPT, PHOTO_PROMPT } = await import('../../../../src/modules/assistants/constants.ts');

const note = readFileSync(new URL('../../support/voice-note.ogg', import.meta.url));
const voice = { kind: 'voice', directPath: '/v/a.enc', mediaKey: 'AQID', mimetype: 'audio/ogg; codecs=opus' };
const photo = { kind: 'photo', directPath: '/v/b.enc', mediaKey: 'AQID', mimetype: 'image/jpeg' };

/** A worker job whose turn says `text` and, when given, carries `media` sealed the way the inbox seals it. */
function job(text, media?) {
  const row = { project: 'p1', id: 'turn-1' };
  return {
    turn: { ...row, value: pack('turn', row, { text }), ...(media && { media: pack('turn-media', row, media) }) },
  };
}
/** A reader that serves `bytes` and answers `said`, recording what the model was sent. */
function reader(bytes: Buffer | Error, said: string | Error = 'Spin in Bath tomorrow?') {
  const sent: any[] = [];
  const fail = (v) => (v instanceof Error ? Promise.reject(v) : Promise.resolve(v));
  return {
    sent,
    read: {
      download: async (_media, signal) => (sent.push({ signal }), fail(bytes)),
      readMedia: async (_key, _options, part, prompt, signal) => (sent.push({ part, prompt, signal }), fail(said)),
    },
  };
}

it('leaves a plain text turn as it is, with no download or model call', async () => {
  const r = reader(Error('must not download'));
  assert.deepEqual(await heard('k', job('Hi'), {}, r.read), { text: 'Hi' });
  assert.equal(r.sent.length, 0);
});
it('treats typed marker text as text: only the sealed field makes a turn media', async () => {
  const r = reader(Error('must not download'));
  assert.deepEqual(await heard('k', job(MARKER.voice), {}, r.read), { text: MARKER.voice });
});
it('transcribes a voice note as WAV with the transcription prompt', async () => {
  const r = reader(note);
  assert.deepEqual(await heard('k', job(MARKER.voice, voice), {}, r.read), {
    text: `${MARKER.voice} Spin in Bath tomorrow?`,
  });
  const [fetched, asked] = r.sent;
  assert.equal(asked.prompt, VOICE_PROMPT);
  assert.equal(asked.part.input_audio.format, 'wav');
  assert.equal(Buffer.from(asked.part.input_audio.data, 'base64').toString('latin1', 0, 4), 'RIFF');
  assert.equal(asked.signal, fetched.signal, 'the download and the model call share one deadline');
});
it('describes a photo as a data URL and keeps its caption after the description', async () => {
  const r = reader(Buffer.from('jpeg bytes'), 'A timetable.');
  const text = `${MARKER.photo}\nCaption: which one?`;
  const out = await heard('k', job(text, { ...photo, caption: 'which one?' }), {}, r.read);
  assert.deepEqual(out, { text: `${MARKER.photo} A timetable.\nCaption: which one?` });
  assert.equal(r.sent[1].prompt, PHOTO_PROMPT);
  assert.equal(r.sent[1].part.image_url.url, `data:image/jpeg;base64,${Buffer.from('jpeg bytes').toString('base64')}`);
});
it('sends the fallback with no download for a message sealed as unreadable', async () => {
  const r = reader(Error('must not download'));
  assert.deepEqual(await heard('k', job(MARKER.sticker, { fallback: true }), {}, r.read), {
    text: MARKER.sticker,
    fallback: true,
  });
});
it('falls back when the voice note cannot be downloaded, decoded or transcribed', async () => {
  const cases = [reader(Error('network')), reader(Buffer.from('not ogg')), reader(note, Error('provider 400'))];
  for (const r of cases)
    assert.deepEqual(await heard('k', job(MARKER.voice, voice), {}, r.read), {
      text: MARKER.voiceFailed,
      fallback: true,
    });
});
it('answers the caption when its photo cannot be read, and falls back when there is none', async () => {
  const r = reader(Error('network'));
  assert.deepEqual(await heard('k', job('x', { ...photo, caption: 'is this on?' }), {}, r.read), {
    text: `${MARKER.photoFailed} is this on?`,
  });
  assert.deepEqual(await heard('k', job('x', photo), {}, r.read), { text: MARKER.photoFailed, fallback: true });
});
it('refuses an image type no provider takes, before downloading it', async () => {
  const r = reader(Buffer.from('gif'));
  const out = await heard('k', job('x', { ...photo, mimetype: 'image/gif' }), {}, r.read);
  assert.deepEqual([out, r.sent.length], [{ text: MARKER.photoFailed, fallback: true }, 0]);
});
