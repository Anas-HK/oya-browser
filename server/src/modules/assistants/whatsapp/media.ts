/**
 * What a WhatsApp message that is not plain text becomes. On receipt, no network and no model: each kind gets a fixed
 * marker (so a repeated delivery is the same message) and, for a voice note or photo within the caps, the reference
 * the worker downloads it by, after the contact allowlist and rate limits have passed. Everything here comes from the
 * contact's message, so the download goes only to WhatsApp's own media host, by a path that cannot name another.
 */
import { downloadContentFromMessage } from 'baileys';
import { MEDIA_MAX_BYTES, VOICE_MAX_SECONDS } from '../constants.ts';

/** What the worker needs to download and read one voice note or photo; sealed on the turn, never sent anywhere else. */
export type Media = {
  /** Which prompt reads it, and the decryption key's media type. */
  kind: 'voice' | 'photo';
  /** Its path on MEDIA_HOST, checked against SAFE_PATH. */
  directPath: string;
  /** Its decryption key, base64. */
  mediaKey: string;
  /** The type WhatsApp states, which picks the image part's type. */
  mimetype: string;
  /** A photo's caption, kept for when the photo itself cannot be read. */
  caption?: string;
};
/** What a non-text turn carries, sealed: the media to read, or only that the contact gets the fallback. */
export type Sealed = Partial<Media> & {
  /** True for a message Oya does not read (a sticker, a video, a voice note over the cap). */
  fallback?: boolean;
};
/** A received message as the turn's text, plus the media to read when there is some. */
export type Received = {
  /** The marker (and caption) the turn's text becomes. */
  text: string;
  /** The voice note or photo to read in the worker. */
  media?: Media;
  /** True when the contact gets the fallback without any model call. */
  fallback?: boolean;
};

/** WhatsApp's media host, the only one a download may reach. */
const MEDIA_HOST = 'mmg.whatsapp.net';
/** A path on that host: one leading slash, no second one, no user-info '@' or backslash that could redirect it. */
const SAFE_PATH = /^\/(?!\/)[^@\\\s]*$/;

/** The markers a contact's history shows for each kind (the designer's table); the reply model sees the same text. */
export const MARKER = {
  voice: '[Voice note]',
  voiceFailed: "[Voice note, couldn't open]",
  photo: '[Photo]',
  photoFailed: "[Photo, couldn't open]",
  sticker: '[Sticker]',
  video: '[Video]',
  document: '[Document]',
  location: '[Location]',
  other: '[Unsupported message]',
};

/** Message kinds Oya does not read, by their Baileys content key, each with its marker. */
const UNREAD: Record<string, string> = {
  stickerMessage: MARKER.sticker,
  videoMessage: MARKER.video,
  ptvMessage: MARKER.video,
  documentMessage: MARKER.document,
  documentWithCaptionMessage: MARKER.document,
  locationMessage: MARKER.location,
  liveLocationMessage: MARKER.location,
};

/** Content keys that carry nothing a contact said (a receipt, a key exchange): no turn at all. */
const SILENT = new Set(['protocolMessage', 'senderKeyDistributionMessage', 'reactionMessage', 'messageContextInfo']);

/** A non-text message as a turn, or null when it should not become one. */
export function received(content): Received | null {
  if (content?.audioMessage) return voice(content.audioMessage);
  if (content?.imageMessage) return photo(content.imageMessage);
  const keys = Object.keys(content ?? {}).filter((key) => !SILENT.has(key));
  if (!keys.length) return null;
  const known = keys.find((key) => Object.hasOwn(UNREAD, key));
  return { text: known ? UNREAD[known] : MARKER.other, fallback: true };
}

/** A voice note within the caps, or the fallback. */
function voice(audio): Received {
  const fits = Number(audio.seconds) <= VOICE_MAX_SECONDS && withinSize(audio);
  const media = fits && reference('voice', audio);
  return media ? { text: MARKER.voice, media } : { text: MARKER.voiceFailed, fallback: true };
}

/** A photo within the cap; past it, or unreadable, its caption alone still makes a turn. */
function photo(image): Received {
  const caption = typeof image.caption === 'string' && image.caption.trim() ? image.caption.trim() : undefined;
  const media = withinSize(image) && reference('photo', image, caption);
  if (media) return { text: caption ? `${MARKER.photo}\nCaption: ${caption}` : MARKER.photo, media };
  return caption ? { text: `${MARKER.photoFailed} ${caption}` } : { text: MARKER.photoFailed, fallback: true };
}

/** The size WhatsApp states, which the download checks again. */
const withinSize = (m) => Number(m.fileLength) > 0 && Number(m.fileLength) <= MEDIA_MAX_BYTES;

/** The download reference, or null when the path or key is unusable. */
function reference(kind: Media['kind'], m, caption?: string): Media | null {
  if (typeof m.directPath !== 'string' || !SAFE_PATH.test(m.directPath) || !m.mediaKey?.length) return null;
  const mediaKey = Buffer.from(m.mediaKey).toString('base64');
  return { kind, directPath: m.directPath, mediaKey, mimetype: String(m.mimetype || ''), ...(caption && { caption }) };
}

/**
 * Download and decrypt one voice note or photo, stopping at MEDIA_MAX_BYTES; never follows a URL from the message.
 * Baileys' fetch takes no abort signal, so the whole download races `signal` here: a stalled host cannot hold the turn.
 */
export function download(media: Media, signal: AbortSignal): Promise<Buffer> {
  if (!SAFE_PATH.test(media.directPath)) return Promise.reject(Error('Unsafe media path'));
  const source = { directPath: media.directPath, mediaKey: Buffer.from(media.mediaKey, 'base64'), url: undefined };
  const type = media.kind === 'voice' ? 'audio' : 'image';
  const work = downloadContentFromMessage(source, type, { host: MEDIA_HOST }).then(capped);
  return Promise.race([work, aborted(signal)]);
}

/** Rejects when `signal` aborts; the race above then stops waiting for a download that will never finish. */
const aborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    signal.throwIfAborted();
    signal.addEventListener('abort', () => reject(Error('Media download timed out')), { once: true });
  });

/** The stream's bytes, refusing more than MEDIA_MAX_BYTES as they arrive rather than after. */
async function capped(stream: AsyncIterable<Buffer>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > MEDIA_MAX_BYTES) throw Error('Media too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
