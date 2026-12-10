/** Small helpers over node:http: cookies, request bodies, responses and HTML escaping. */
import { trainingLocation, trainingMarkup } from './training.ts';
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
/** A request exceeded the fixture size limit, including on chunked transfers. */
export class BodyTooLarge extends Error {}

/** Drain the oversized request so the listener can still return its 413 response. */
function refuseBody(req: Request): never {
  req.resume();
  throw new BodyTooLarge();
}

/** Count incoming bytes before buffering each chunk and leave the socket available to return 413. */
export async function boundedBody(req: Request, limit: number) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > limit) refuseBody(req);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, bytes);
}

/** The request body, from a form post or JSON. */
export async function bodyOf(req: Request): Promise<Fields> {
  const raw = (await boundedBody(req, MAX_BODY_BYTES)).toString('utf8');
  if ((req.headers['content-type'] || '').includes('json'))
    return normalizeFields(raw ? (JSON.parse(raw) as unknown) : {});
  return Object.fromEntries(new URLSearchParams(raw));
}
/** Sends HTML. */
export const html = (res: Response, body: string, status = Status.OK) =>
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }).end(trainingMarkup(body));
/** Sends JSON. */
export const json = (res: Response, body: unknown, status = Status.OK) =>
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
/** Redirects. */
export const redirect = (res: Response, to: string) =>
  res.writeHead(Status.REDIRECT, { location: trainingLocation(to) }).end();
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
