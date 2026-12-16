/** Authenticate the whole file even on platforms where the OS wrapper alone provides confidentiality. */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { sealable, type Sealer } from '../app/config-store.ts';
import { DATA_KEY_BYTES, LENGTH_BYTES, NONCE_BYTES, TAG_BYTES } from './constants.ts';
import { LoginError } from './entries.ts';

/** Refuse Linux's basic_text fallback as well as absent or locked keychains. */
export function keychain(safe: Sealer) {
  if (!sealable(safe) || !safe?.encryptString || !safe.decryptString) throw new LoginError('locked');
  return safe as Required<NonNullable<Sealer>>;
}

/** Only the system-encrypted data key and its size precede the encrypted record. */
function wrapKey(safe: Sealer, key: Buffer): Buffer {
  const wrapped = keychain(safe).encryptString(key.toString('base64'));
  if (!wrapped.length) throw new LoginError('locked');
  const size = Buffer.alloc(LENGTH_BYTES);
  size.writeUInt32BE(wrapped.length);
  return Buffer.concat([size, wrapped]);
}

/** A fresh random data key keeps user data out of keychain calls and makes key reuse impossible. */
export function sealVault(safe: Sealer, vault: object): Buffer {
  const key = randomBytes(DATA_KEY_BYTES);
  const header = wrapKey(safe, key);
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const body = cipher.update(JSON.stringify(vault), 'utf8');
  const tail = cipher.final();
  return Buffer.concat([header, nonce, cipher.getAuthTag(), body, tail]);
}

/** Reject truncation or tampering before exposing any decoded JSON to the repository. */
export function openVault(safe: Sealer, data: Buffer): unknown {
  const start = LENGTH_BYTES + data.readUInt32BE();
  const tag = start + NONCE_BYTES;
  const body = tag + TAG_BYTES;
  if (body >= data.length || start === LENGTH_BYTES) throw new LoginError('storage');
  const raw = keychain(safe).decryptString(data.subarray(LENGTH_BYTES, start));
  const cipher = createDecipheriv('aes-256-gcm', Buffer.from(raw, 'base64'), data.subarray(start, tag));
  cipher.setAuthTag(data.subarray(tag, body));
  return JSON.parse(Buffer.concat([cipher.update(data.subarray(body)), cipher.final()]).toString('utf8'));
}
