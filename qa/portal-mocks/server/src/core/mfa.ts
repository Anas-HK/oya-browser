/** Verification codes: authenticator (TOTP) checks, and emailed or texted codes. */
import { createHmac, randomInt } from 'node:crypto';
import { deliverMessage } from '../messaging/index.ts';
import type { Account, Message, Portal } from '../types/index.ts';
import { TOTP_STEP_MS } from './constants.ts';
import { codes, outbox } from './state.ts';

/** Digits in every verification code. */
const OTP_DIGITS = 6;
/** 10^OTP_DIGITS: codes are taken modulo this. */
const OTP_MODULUS = 1_000_000;
/** How long an emailed or texted code stays valid: 10 minutes. */
const EMAIL_CODE_TTL_MS = 600_000;
/** RFC 6238: the step counter is an 8-byte big-endian integer. */
const TOTP_COUNTER_BYTES = 8;
/** RFC 4226 dynamic truncation: the low 4 bits of the last byte pick the offset. */
const TOTP_OFFSET_MASK = 0x0f;
/** RFC 4226 dynamic truncation: drop the sign bit. */
const TOTP_VALUE_MASK = 0x7fffffff;
/** Bits per base32 character. */
const BASE32_BITS = 5;

/** RFC 6238 code for a base32 seed at a 30 s step (SHA-1, 6 digits). */
export function totpAt(seed: string | undefined, step: number) {
  if (!seed) throw new Error('Authenticator seed is missing');
  const key = decodeSeed(seed);
  const counter = Buffer.alloc(TOTP_COUNTER_BYTES);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', key).update(counter).digest();
  const o = h.readUInt8(h.length - 1) & TOTP_OFFSET_MASK;
  return String((h.readUInt32BE(o) & TOTP_VALUE_MASK) % OTP_MODULUS).padStart(OTP_DIGITS, '0');
}
/** True when `code` is the seed's code now, or one step either side (clock skew). */
export function totpOk(seed: string | undefined, code: string) {
  const step = Math.floor(Date.now() / TOTP_STEP_MS);
  return [-1, 0, 1].some((d) => totpAt(seed, step + d) === (code || '').replace(/\s/g, ''));
}
/** Emails a fresh 6-digit code to the account and remembers it for 10 minutes. */
export function sendCode(portal: Portal, account: Account, brand: string, channel = 'email') {
  const code = String(randomInt(0, OTP_MODULUS)).padStart(OTP_DIGITS, '0');
  codes.set(`${portal}|${account.user}`, { code, at: Date.now() });
  const body = `Your ${brand} verification code is ${code}. It expires in 10 minutes. If you did not try to sign in, contact support.`;
  const message = codeMessage(account, brand, channel, body);
  outbox.push(message);
  void deliverMessage(message);
}
/** True when `code` is the last one emailed to this account and still fresh. */
export function emailedOk(portal: Portal, account: Account, code: string) {
  const sent = codes.get(`${portal}|${account.user}`);
  return !!sent && Date.now() - sent.at < EMAIL_CODE_TTL_MS && sent.code === (code || '').trim();
}
/** The newest message for an address, the way Oya's email/sms relay factor polls it. */
export function latestMail(to: string | null) {
  return outbox.filter((m) => !to || m.to === to).at(-1) ?? null;
}
/** Return a copy of captured messages for the local inbox. */
export const capturedMessages = () => outbox.map((message) => ({ ...message }));

/** Decode the base32 authenticator secret into HMAC key bytes. */
function decodeSeed(seed: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = Array.from(seed.replace(/[^A-Z2-7]/gi, '').toUpperCase())
    .map((c) => alphabet.indexOf(c).toString(2).padStart(BASE32_BITS, '0'))
    .join('');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
}

/** Construct a captured message without mixing provider credentials into the outbox. */
function codeMessage(account: Account, brand: string, channel: string, body: string): Message {
  return {
    to: channel === 'sms' ? account.phone : account.email,
    channel,
    subject: `${brand} verification code`,
    body,
    at: Date.now(),
  };
}
