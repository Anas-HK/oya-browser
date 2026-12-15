/** Strict schemas exclude unsolicited identity, page data and credentials from report bodies. */
import { HttpError } from '../../platform/errors.ts';
import { Status } from '../../platform/http-status.ts';
import { MAX_BROWSERS } from './constants.ts';

/** Rejections never echo untrusted values into error handling or logs. */
export function requireValid(ok: unknown, message = 'Invalid report.') {
  if (!ok) throw new HttpError(Status.BAD_REQUEST, message);
}

/** Only the named fields, including required fields, are valid. */
export function fields(body: Record<string, unknown>, ...names: string[]) {
  requireValid(
    body &&
      typeof body === 'object' &&
      !Array.isArray(body) &&
      Object.keys(body).length === names.length &&
      names.every((k) => Object.hasOwn(body, k)),
  );
}

/** Use one canonical representation for suppression and deduplication. */
export function uuid(value: unknown) {
  requireValid(
    typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value),
    'Enter the full installation or registration ID.',
  );
  return String(value).toLowerCase();
}

/** Text visible in the console and audit history must fit and cannot contain control characters. */
export function label(value: unknown, kind: 'name' | 'reason') {
  const text = typeof value === 'string' ? value.trim() : '';
  const shape = kind === 'name' ? /^[^\p{Cc}\p{Cf}]{1,80}$/u : /^[^\p{Cc}\p{Cf}]{1,240}$/u;
  requireValid(shape.test(text), 'Enter a valid ' + kind + '.');
  return text;
}

/** Only bounded, versioned aggregate counts may update a registration. */
export function reading(body) {
  fields(body, 'version', 'browsers');
  const { version, browsers } = body;
  requireValid(typeof version === 'string' && /^[\w.-]{1,32}$/.test(version));
  requireValid(Number.isInteger(browsers) && browsers >= 0 && browsers <= MAX_BROWSERS);
  return { version, browsers };
}
