/** What each kind of WhatsApp message becomes on receipt, and that a download can only reach WhatsApp's media host. */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { received, download, MARKER } from '../../../../../src/modules/assistants/whatsapp/media.ts';
import { MEDIA_MAX_BYTES, VOICE_MAX_SECONDS } from '../../../../../src/modules/assistants/constants.ts';

const ref = { directPath: '/v/t62.7117-24/abc.enc?ccb=11', mediaKey: new Uint8Array([1, 2, 3]), fileLength: 4000 };
const note = { audioMessage: { ...ref, seconds: 12, mimetype: 'audio/ogg; codecs=opus', ptt: true } };
const shot = (extra = {}) => ({ imageMessage: { ...ref, mimetype: 'image/jpeg', ...extra } });

it('keeps a voice note within the caps as a marker and a sealed download reference', () => {
  const { text, media } = received(note)!;
  assert.equal(text, MARKER.voice);
  assert.deepEqual(media, {
    kind: 'voice',
    directPath: ref.directPath,
    mediaKey: 'AQID',
    mimetype: 'audio/ogg; codecs=opus',
  });
});
it('sends a voice note longer than the cap straight to the fallback', () => {
  const long = { audioMessage: { ...note.audioMessage, seconds: VOICE_MAX_SECONDS + 1 } };
  assert.deepEqual(received(long), { text: MARKER.voiceFailed, fallback: true });
});
it('sends media larger than the cap, or with no stated size, straight to the fallback', () => {
  assert.equal(received(shot({ fileLength: MEDIA_MAX_BYTES + 1 }))!.fallback, true);
  assert.equal(received(shot({ fileLength: undefined }))!.fallback, true);
});
it('keeps a photo caption with the photo, and alone when the photo cannot be fetched', () => {
  assert.equal(received(shot({ caption: ' Is this class on? ' }))!.text, `${MARKER.photo}\nCaption: Is this class on?`);
  const unsafe = received(shot({ caption: 'Is this on?', directPath: '@evil.test/x' }))!;
  assert.deepEqual(unsafe, { text: `${MARKER.photoFailed} Is this on?` });
});
it('never keeps a download path that could name another host', () => {
  for (const directPath of ['@evil.test/x', '//evil.test/x', 'evil.test/x', '/a b', '/a\\@b', undefined])
    assert.deepEqual(received(shot({ directPath })), { text: MARKER.photoFailed, fallback: true }, String(directPath));
});
it('gives stickers, videos, documents, locations and unknown kinds their marker and the fallback', () => {
  const kinds = {
    stickerMessage: MARKER.sticker,
    videoMessage: MARKER.video,
    documentMessage: MARKER.document,
    locationMessage: MARKER.location,
    pollCreationMessage: MARKER.other,
  };
  for (const [key, text] of Object.entries(kinds)) assert.deepEqual(received({ [key]: {} }), { text, fallback: true });
});
it('makes no turn of a message that carries nothing the contact said', () => {
  assert.equal(received({ protocolMessage: {}, messageContextInfo: {} }), null);
  assert.equal(received(undefined), null);
});
it('refuses to download from a path that could name another host', async () => {
  const media = { kind: 'photo' as const, directPath: '@evil.test/x', mediaKey: 'AQID', mimetype: 'image/jpeg' };
  await assert.rejects(download(media, AbortSignal.timeout(1000)), /Unsafe media path/);
});
it('gives up on a download that stalls, at the media deadline', async (t) => {
  t.mock.method(globalThis, 'fetch', () => new Promise(() => {}));
  const media = { kind: 'photo' as const, directPath: '/v/stalls.enc', mediaKey: 'AQID', mimetype: 'image/jpeg' };
  const deadline = new AbortController();
  const pending = download(media, deadline.signal);
  deadline.abort();
  await assert.rejects(pending, /timed out/);
});
it('refuses a download larger than the cap even when WhatsApp understated its size', async (t) => {
  const { Readable } = await import('node:stream');
  const big = Buffer.alloc(MEDIA_MAX_BYTES + 64 * 1024);
  t.mock.method(globalThis, 'fetch', async () => new Response(Readable.toWeb(Readable.from([big])) as any));
  const media = { kind: 'photo' as const, directPath: '/v/big.enc', mediaKey: 'AQID', mimetype: 'image/jpeg' };
  await assert.rejects(download(media, AbortSignal.timeout(5000)), /Media too large/);
});
