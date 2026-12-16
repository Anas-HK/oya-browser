/** Validate encrypted records and browser-supplied edits with one definition of a personal login. */
import { randomUUID } from 'node:crypto';
import type { LoginEdit, LoginFailure, LoginLabel } from '../../shared/personal-logins.ts';
import { MAX_LOGINS, MAX_PASSWORD, MAX_SITE, MAX_USERNAME } from './constants.ts';

/** Main-process-only login. Never spread this object into a response. */
export interface Login extends LoginLabel {
  /** Only an authorized document can claim this field. */
  password: string;
}

/** Carry a fixed code across the IPC boundary instead of native exception details. */
export class LoginError extends Error {
  /** Localized by the trusted UI. */
  readonly code: LoginFailure;
  /** Reject without embedding the originating data. */
  constructor(code: LoginFailure) {
    super(code);
    this.code = code;
  }
}

/** URL paths and queries are never part of a saved credential or shown in a prompt. */
export function site(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value)) return;
  const url = URL.parse(value);
  if (url?.protocol !== 'https:' || url.username || url.password || url.origin.length > MAX_SITE) return;
  return url.origin;
}

/** Explicit projection is the only way to send stored metadata to the shell. */
export function loginLabel({ id, origin, username }: Login): LoginLabel {
  return { id, origin, username };
}

/** Treat malformed data as unreadable instead of silently discarding the damaged entries. */
function validLogin(login: Login): boolean {
  if (!login || typeof login.id !== 'string' || !login.id || !login.origin || login.origin !== site(login.origin))
    return false;
  const { username, password } = login;
  if (typeof username !== 'string' || !username.trim() || username.length > MAX_USERNAME) return false;
  return typeof password === 'string' && !!password && password.length <= MAX_PASSWORD;
}

/** Reject ambiguous ids even if the file decrypted successfully. */
export function validRows(rows: Login[]): boolean {
  if (!Array.isArray(rows) || rows.length > MAX_LOGINS || !rows.every(validLogin)) return false;
  return new Set(rows.map((row) => row.id)).size === rows.length;
}

/** Changing a site's origin requires a fresh entry, never forwarding a previously stored secret. */
function replacement(entry: LoginEdit, old?: Login): Login {
  const origin = site(entry?.origin);
  if (!origin || (old && old.origin !== origin) || typeof entry.username !== 'string') throw new LoginError('invalid');
  const password = entry.password === '' && old ? old.password : entry.password;
  const login = { id: old?.id ?? randomUUID(), origin, username: entry.username.trim(), password };
  if (!validLogin(login)) throw new LoginError('invalid');
  return login;
}

/** Only an explicit edit may change an existing origin/username pair. */
export function upsert(rows: Login[], entry: LoginEdit): Login[] {
  const old = rows.find((row) => row.id === entry?.id);
  if (entry?.id !== undefined && !old) throw new LoginError('stale');
  const login = replacement(entry, old);
  if (rows.some((r) => r !== old && r.origin === login.origin && r.username === login.username))
    throw new LoginError('duplicate');
  if (!old && rows.length >= MAX_LOGINS) throw new LoginError('limit');
  return old ? rows.map((row) => (row === old ? login : row)) : [...rows, login];
}
