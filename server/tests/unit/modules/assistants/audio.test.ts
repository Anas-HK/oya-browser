/** Voice notes become 16 kHz mono WAV, and anything that is not a well-formed Ogg/Opus note is refused. */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { duration, oggToWav, packets, wav } from '../../../../src/modules/assistants/audio.ts';
import { VOICE_MAX_SECONDS, VOICE_SAMPLE_RATE } from '../../../../src/modules/assistants/constants.ts';

const note = readFileSync(new URL('../../support/voice-note.ogg', import.meta.url));

/** One Ogg page holding the given lacing values and that many bytes of payload. */
function page(laces: number[]) {
  const head = Buffer.alloc(27);
  head.write('OggS', 0, 'latin1');
  head[26] = laces.length;
  const body = Buffer.concat(laces.map((size, i) => Buffer.alloc(size, i + 1)));
  return Buffer.concat([head, Buffer.from(laces), body]);
}

/** One Ogg page holding exactly this packet, laced in 255-byte runs. */
function holding(packet: Buffer) {
  const laces = [...Array(Math.floor(packet.length / 255)).fill(255), packet.length % 255];
  const head = Buffer.alloc(27);
  head.write('OggS', 0, 'latin1');
  head[26] = laces.length;
  return Buffer.concat([head, Buffer.from(laces), packet]);
}

it('turns a WhatsApp voice note into 16 kHz mono 16-bit WAV of the same length', async () => {
  const out = await oggToWav(note);
  assert.equal(out.toString('latin1', 0, 4), 'RIFF');
  assert.equal(out.toString('latin1', 8, 16), 'WAVEfmt ');
  assert.deepEqual([out.readUInt16LE(22), out.readUInt32LE(24), out.readUInt16LE(34)], [1, VOICE_SAMPLE_RATE, 16]);
  assert.equal(out.readUInt32LE(4), out.length - 8);
  const seconds = out.readUInt32LE(40) / 2 / VOICE_SAMPLE_RATE;
  assert.ok(seconds > 3 && seconds < 4, `decoded ${seconds}s`);
});
it('joins a packet that spans lacing values of 255 and splits at the short one', () => {
  const [first, second] = packets(page([255, 10, 3]));
  assert.deepEqual([first.length, second.length], [265, 3]);
});
it('refuses bytes that are not an Ogg stream', async () => {
  await assert.rejects(oggToWav(Buffer.from('not audio at all, just text')), /Not an Ogg stream/);
});
it('refuses a page whose lacing table claims more bytes than are there', () => {
  assert.throws(() => packets(page([200]).subarray(0, 100)), /Truncated Ogg page/);
});
it('refuses an Ogg stream that is not Opus', async () => {
  await assert.rejects(oggToWav(page([8])), /Not an Opus voice note/);
});
it('reads how long a packet plays from its own header, whatever the frame count', () => {
  assert.equal(duration(Buffer.from([0x78])), 200); // SILK 20 ms, one frame
  assert.equal(duration(Buffer.from([0xfc])), 200); // CELT 20 ms, one frame
  assert.equal(duration(Buffer.from([0xfd])), 400); // CELT 20 ms, two frames
  assert.equal(duration(Buffer.from([0x1b, 6])), 3600); // SILK 60 ms, six frames stated
  assert.equal(duration(Buffer.from([])), 1200); // empty: the decoder conceals it as 120 ms
});
it('refuses a note whose packets play past the cap before decoding any, however few they are', async () => {
  const [head, tags] = packets(note);
  const sixty = Buffer.from([0x1b, 2]); // SILK 60 ms twice: 120 ms in one 2-byte packet
  const frames = Array((VOICE_MAX_SECONDS * 1000) / 120 + 1).fill(sixty);
  const stream = Buffer.concat([head, tags, ...frames].map(holding));
  await assert.rejects(oggToWav(stream), /Voice note too long/);
});
it('refuses a note of empty packets before decoding, though each plays as 120 ms of filled-in audio', async () => {
  const [head, tags] = packets(note);
  const empty = Array((VOICE_MAX_SECONDS * 1000) / 120 + 1).fill(Buffer.alloc(0));
  await assert.rejects(oggToWav(Buffer.concat([head, tags, ...empty].map(holding))), /Voice note too long/);
});
it('refuses a note that decodes to no audio at all', async () => {
  const [head, tags] = packets(note);
  await assert.rejects(oggToWav(Buffer.concat([head, tags].map(holding))), /no audio/);
});
it('stops reading packets once a note holds more than a capped note could', () => {
  const tiny = holding(Buffer.alloc(0));
  assert.throws(() => packets(Buffer.concat(Array(60).fill(tiny)), 50), /Voice note too long/);
});
it('clips samples outside full scale instead of wrapping them', () => {
  const out = wav(new Float32Array([2, -2, 0]));
  assert.deepEqual([out.readInt16LE(44), out.readInt16LE(46), out.readInt16LE(48)], [0x7fff, -0x7fff, 0]);
});
