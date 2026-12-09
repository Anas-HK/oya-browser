/** core: http responsibilities. */
import type { Fields, Request, Response } from '../types/index.ts';
import { Status } from './constants.ts';
/** The request's cookies as an object. */
export function cookies(req: Request) {
  return Object.fromEntries(
    (req.headers.cookie || '')
      .split(/;\s*/)
      .filter(Boolean)
      .map((c) => [c.split('=')[0], decodeURIComponent(c.split('=').slice(1).join('='))]),
  );
}
/** The request body, from a form post or JSON. */
export async function bodyOf(req: Request): Promise<Fields> {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  if ((req.headers['content-type'] || '').includes('json')) return normalizeFields(raw ? JSON.parse(raw) : {});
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
/** Escapes text for HTML. */
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Validate JSON scalars at the HTTP boundary instead of spreading untyped input. */
export function normalizeFields(value: unknown): Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a form object');
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, item === false || item == null ? '' : String(item)]),
  );
}
