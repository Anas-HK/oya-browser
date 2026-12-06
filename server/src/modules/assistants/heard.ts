/**
 * The text a turn stands for. Plain text is itself; a voice note or photo the WhatsApp device sealed on the turn is
 * downloaded and read by the project's model here, in the worker, after the contact allowlist and rate limits have run
 * at receipt, so a blocked or flooding contact never costs a model call. What is media is decided only by that sealed
 * field, never by the marker text, which anyone can type.
 */
import { unpack } from './records.ts';
import { oggToWav } from './audio.ts';
import { readMedia } from './model.ts';
import { download, MARKER, type Media, type Sealed } from './whatsapp/media.ts';
import { FAILURE_LOG_CHARS, MEDIA_MS, PHOTO_PROMPT, VOICE_PROMPT } from './constants.ts';

/** What a turn stands for once its media is read. */
export type Heard = {
  /** The text the reply model and the history see. */
  text: string;
  /** True when the contact gets the can't-open reply instead of a model reply. */
  fallback?: boolean;
};
/** Photo types every provider's image input takes. */
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
/** How a voice note or photo reaches the model; a seam for tests. */
export type MediaReader = {
  /** Fetch the media bytes from WhatsApp. */
  download: typeof download;
  /** Turn the media into text with the project's model. */
  readMedia: typeof readMedia;
};
/** The real download and model call. */
const reader: MediaReader = { download, readMedia };

/** The turn's text with any media read, or its fallback marker. */
export async function heard(key, job, options, read: MediaReader = reader): Promise<Heard> {
  const text = unpack('turn', job.turn).text;
  if (!job.turn.media) return { text };
  const media = unpack('turn-media', { ...job.turn, value: job.turn.media }) as Sealed;
  return media.fallback
    ? { text, fallback: true }
    : described(key, media as Media, options, read).catch(unreadable(media as Media));
}

/** A failed read is logged by its error alone, never the media or its text, and answered by unread(). */
const unreadable = (media: Media) => (error) => {
  console.error('[assistants] media could not be read:', failure(error));
  return unread(media);
};

/** Why a read failed, short enough for a log line. */
const failure = (error) => String(error?.message ?? error).slice(0, FAILURE_LOG_CHARS);
/** A failed photo with a caption still answers the caption; anything else gets the fallback. */
function unread(media: Media): Heard {
  if (media.kind === 'photo' && media.caption) return { text: `${MARKER.photoFailed} ${media.caption}` };
  return { text: media.kind === 'voice' ? MARKER.voiceFailed : MARKER.photoFailed, fallback: true };
}

/** Download, convert and read one voice note or photo, all within MEDIA_MS. */
async function described(key, media: Media, options, read: MediaReader): Promise<Heard> {
  // One deadline for the download and the model call together, so the reply still has its REPLY_MS inside the lease.
  const signal = AbortSignal.timeout(MEDIA_MS);
  if (media.kind === 'photo') photoType(media);
  const bytes = await read.download(media, signal);
  if (media.kind === 'voice')
    return { text: `${MARKER.voice} ${await read.readMedia(key, options, await audio(bytes), VOICE_PROMPT, signal)}` };
  const said = await read.readMedia(key, options, image(media, bytes), PHOTO_PROMPT, signal);
  return { text: `${MARKER.photo} ${said}${media.caption ? `\nCaption: ${media.caption}` : ''}` };
}

/** A voice note as an OpenAI-style audio part. */
const audio = async (bytes: Buffer) => ({
  type: 'input_audio',
  input_audio: { data: (await oggToWav(bytes)).toString('base64'), format: 'wav' },
});

/** A photo as an OpenAI-style image part; a type no provider takes is refused. */
function image(media: Media, bytes: Buffer) {
  return { type: 'image_url', image_url: { url: `data:${photoType(media)};base64,${bytes.toString('base64')}` } };
}
/** The photo's type, refused before any download when no provider takes it (HEIC, GIF). */
function photoType(media: Media) {
  const type = media.mimetype.split(';')[0].trim();
  if (!PHOTO_TYPES.has(type)) throw Error('Unsupported image type');
  return type;
}
