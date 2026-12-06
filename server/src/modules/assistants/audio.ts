/**
 * A WhatsApp voice note (Ogg/Opus) as 16 kHz mono WAV: the format OpenAI-style audio input takes, which Gemini's
 * OpenAI-compatible endpoint requires (it refuses Ogg). The note comes from a contact, so every length is checked
 * against the bytes actually there and the decoded audio is capped again, whatever the message claimed.
 */
import { OpusDecoder } from 'opus-decoder';
import { VOICE_MAX_SECONDS, VOICE_SAMPLE_RATE } from './constants.ts';
import { MS_PER_SECOND } from '../../platform/constants.ts';

/** Ogg page layout: the capture pattern, where the segment count sits, the fixed header, and a full lacing value. */
const OGG = { magic: 'OggS', segments: 26, header: 27, lace: 255 };
/** The first packet of an Opus stream, and where its pre-skip (little-endian) sits. */
const OPUS_HEAD = { magic: 'OpusHead', preSkip: 10 };
/** 16-bit mono PCM: bytes per sample, full scale, the fmt chunk's size and PCM's format tag, one channel. */
const PCM = { bytes: 2, scale: 0x7fff, fmtSize: 16, format: 1, channels: 1, bits: 16 };
/** Bytes of a WAV header before the sample data, and the RIFF size's offset from the file length. */
const WAV = { header: 44, riffOffset: 8 };

/** The note as WAV bytes; throws when it is not Ogg/Opus or is longer than VOICE_MAX_SECONDS. */
export async function oggToWav(ogg: Buffer): Promise<Buffer> {
  const [head, , ...frames] = packets(ogg, MAX_PACKETS);
  if (head?.toString('latin1', 0, OPUS_HEAD.magic.length) !== OPUS_HEAD.magic) throw Error('Not an Opus voice note');
  if (frames.reduce((sum, frame) => sum + duration(frame), 0) > MAX_DURATION) throw Error('Voice note too long');
  return wav(await decode(head, frames));
}

/** Every packet in the stream, in order, joined across page boundaries; more than `limit` is refused as it is read. */
export function packets(ogg: Buffer, limit = Infinity): Buffer[] {
  const out: Buffer[] = [];
  const partial: Buffer[] = [];
  for (let at = 0; at < ogg.length; at = readPage(ogg, at, out, partial))
    if (out.length > limit) throw Error('Voice note too long');
  return out;
}

/** Collect one page's segments into packets; returns where the next page starts. */
function readPage(ogg: Buffer, at: number, out: Buffer[], partial: Buffer[]) {
  const page = pageAt(ogg, at);
  for (const segment of page.segments) collect(out, partial, ogg, segment);
  return page.next;
}

/** Add one lacing segment to the packet being built, closing it when the segment is short. */
function collect(out: Buffer[], partial: Buffer[], ogg: Buffer, [start, size]: number[]) {
  partial.push(ogg.subarray(start, start + size));
  if (size < OGG.lace) out.push(Buffer.concat(partial.splice(0)));
}

/** One page: each lacing segment's start and size, and where the next page starts. */
function pageAt(ogg: Buffer, at: number) {
  if (ogg.toString('latin1', at, at + OGG.magic.length) !== OGG.magic) throw Error('Not an Ogg stream');
  const sizes = [...ogg.subarray(at + OGG.header, at + OGG.header + (ogg[at + OGG.segments] ?? 0))];
  let start = at + OGG.header + sizes.length;
  const segments = sizes.map((size) => [start, size, (start += size)]);
  if (start > ogg.length) throw Error('Truncated Ogg page');
  return { segments, next: start };
}

/**
 * How long one Opus packet plays, in tenths of a millisecond, from its own header (RFC 6716 section 3.1): the TOC
 * byte's config gives the frame length and its code the frame count. Summed before decoding, so a note packed with
 * 120 ms packets is refused before it can decode to an hour of audio; an empty packet counts as the 120 ms the
 * decoder fills in for it.
 */
export function duration(packet: Buffer): number {
  const toc = packet[0];
  if (toc === undefined) return LOST_PACKET;
  const config = toc >> TOC.configShift;
  const code = toc & TOC.codeMask;
  const frames = code === TOC.counted ? (packet[1] ?? TOC.countMask) & TOC.countMask : FRAMES[code];
  const mode = config < TOC.hybrid ? SILK : config < TOC.celt ? HYBRID : CELT;
  return frames * mode[config % Object.keys(mode).length];
}
/** The Opus TOC byte: config position, code bits, the code that states its own frame count, and its count bits. */
const TOC = { configShift: 3, codeMask: 3, counted: 3, countMask: 0x3f, hybrid: 12, celt: 16 };
/** Frames per packet for the codes that imply it: one, two equal, two different. */
const FRAMES = { 0: 1, 1: 2, 2: 2 };
/** Frame lengths in tenths of a millisecond, by config within each mode. */
const SILK = { 0: 100, 1: 200, 2: 400, 3: 600 };
const HYBRID = { 0: 100, 1: 200 };
const CELT = { 0: 25, 1: 50, 2: 100, 3: 200 };
/** An empty packet: the decoder conceals it as the longest frame, 120 ms, so it counts as that. */
const LOST_PACKET = 1200;
/** Tenths of a millisecond per millisecond, and the two header packets before the audio. */
const UNIT = { tenthsPerMs: 10, headers: 2 };
/** The cap in tenths of a millisecond, and the most packets a capped note may hold at 2.5 ms each. */
const MAX_DURATION = VOICE_MAX_SECONDS * MS_PER_SECOND * UNIT.tenthsPerMs;
const MAX_PACKETS = MAX_DURATION / CELT[0] + UNIT.headers;

/** Decode the audio packets to the first channel's samples at VOICE_SAMPLE_RATE. */
async function decode(head: Buffer, frames: Buffer[]): Promise<Float32Array> {
  const preSkip = head.readUInt16LE(OPUS_HEAD.preSkip);
  // One channel whatever the header says: speech needs no more, and a stereo stream decodes to half the memory.
  const decoder = new OpusDecoder({ sampleRate: VOICE_SAMPLE_RATE, channels: 1, preSkip });
  await decoder.ready;
  try {
    return mono(decoder.decodeFrames(frames).channelData);
  } finally {
    decoder.free();
  }
}

/** The first channel, capped at VOICE_MAX_SECONDS: a voice note is speech, and one channel is all a transcript needs. */
function mono(channels: Float32Array[]): Float32Array {
  const samples = channels[0] ?? new Float32Array();
  if (samples.length > VOICE_MAX_SECONDS * VOICE_SAMPLE_RATE) throw Error('Voice note too long');
  if (!samples.length) throw Error('Voice note has no audio');
  return samples;
}

/** Samples as a 16-bit mono PCM WAV file. */
export function wav(samples: Float32Array): Buffer {
  const data = samples.length * PCM.bytes;
  const out = Buffer.alloc(WAV.header + data);
  header(out, data);
  const pcm = (s: number) => Math.round(Math.max(-1, Math.min(1, s)) * PCM.scale);
  samples.forEach((s, i) => out.writeInt16LE(pcm(s), WAV.header + i * PCM.bytes));
  return out;
}

/** The RIFF/WAVE header, field by field in file order; each value from the sample data's length in bytes. */
const HEADER: [kind: keyof typeof WRITE, value: (data: number) => string | number][] = [
  ['text', () => 'RIFF'],
  ['u32', (data) => WAV.header - WAV.riffOffset + data],
  ['text', () => 'WAVEfmt '],
  ['u32', () => PCM.fmtSize],
  ['u16', () => PCM.format],
  ['u16', () => PCM.channels],
  ['u32', () => VOICE_SAMPLE_RATE],
  ['u32', () => VOICE_SAMPLE_RATE * PCM.bytes],
  ['u16', () => PCM.bytes],
  ['u16', () => PCM.bits],
  ['text', () => 'data'],
  ['u32', (data) => data],
];
/** Write the header for `data` bytes of samples. */
const header = (out: Buffer, data: number) =>
  HEADER.reduce((at, [kind, value]) => WRITE[kind](out, value(data), at), 0);

/** Writers for each header field kind: text, 32-bit and 16-bit little-endian; each returns the offset after it. */
const WRITE = {
  text: (out: Buffer, value: string | number, at: number) => at + out.write(String(value), at, 'latin1'),
  u32: (out: Buffer, value: string | number, at: number) => out.writeUInt32LE(Number(value), at),
  u16: (out: Buffer, value: string | number, at: number) => out.writeUInt16LE(Number(value), at),
};
