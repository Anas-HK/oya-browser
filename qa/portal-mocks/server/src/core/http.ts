/** Small helpers over node:http: cookies, request bodies, responses and HTML escaping. */
import type { Fields, Request, Response } from '../types/index.ts';
import { MAX_BODY_BYTES, Status } from './constants.ts';
/** The request's cookies by name. */
export function cookies(req: Request): Partial<Record<string, string>> {
  const pairs = (req.headers.cookie || '').split(/;\s*/).filter(Boolean);
  return Object.fromEntries(
    pairs.map((pair) => {
      const [name = '', ...value] = pair.split('=');
      return [name, decodeURIComponent(value.join('='))];
    }),
  );
}
/** The request body, from a form post or JSON. */
export async function bodyOf(req: Request): Promise<Fields> {
  let raw = '';
  for await (const chunk of req) {
    raw += String(chunk);
    if (raw.length > MAX_BODY_BYTES) throw (req.destroy(), new Error('Request too large'));
  }
  if ((req.headers['content-type'] || '').includes('json'))
    return normalizeFields(raw ? (JSON.parse(raw) as unknown) : {});
  return Object.fromEntries(new URLSearchParams(raw));
}
/** Sends HTML. */
export const html = (res: Response, body: string, status = Status.OK) =>
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }).end(body);
/** Sends JSON. */
export const json = (res: Response, body: unknown, status = Status.OK) =>
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
/** Redirects. */
export const redirect = (res: Response, to: string) => res.writeHead(Status.REDIRECT, { location: to }).end();
/** The entry for `key` in a command table, or undefined. Only own keys count, so `toString` is never a route. */
export function lookup<T>(table: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}
/** The named form fields, each '' when absent, so a handler states exactly which fields it reads. */
export function pick<K extends string>(fields: Fields, ...names: K[]): Record<K, string> {
  return Object.fromEntries(names.map((name) => [name, fields[name] ?? ''])) as Record<K, string>;
}
/** Escapes text for HTML. */
export const esc = (s: string | number | null | undefined) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Validate JSON scalars at the HTTP boundary instead of spreading untyped input. */
export function normalizeFields(value: unknown): Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a form object');
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, item === false || item == null ? '' : String(item)]),
  );
}
