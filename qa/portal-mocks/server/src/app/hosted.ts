/**
 * What a hosted copy (`MOCK_HOSTED=1`) refuses before any route runs. On the internet the test endpoints are
 * a hole: /mock/reset wipes everyone's demo, /mock/totp hands out live sign-in codes, and the launcher lists
 * every account. So only the portal pages, their assets and lookups, a health check and robots.txt answer,
 * and every answer says not to index it. RadMD's outbox stays on its own host: RadMD only emails its sign-in
 * code, so Oya reads it there; a code alone is useless without the account's secret password.
 */
import { Status } from '../core/constants.ts';
import { HOSTED_PORTALS, HOSTS } from '../core/index.ts';
import type { Request, Response } from '../types/index.ts';

/** The header that keeps look-alike portal pages out of search results. */
export const NOINDEX = ['x-robots-tag', 'noindex, nofollow'] as const;

/**
 * Captured forms use inline event handlers and styles. All fetched resources
 * stay on this portal. Vendor handoffs open a new top-level window.
 */
const PORTAL_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');

/** Apply the public baseline even when the router refuses a request or cannot parse its URL. */
export function hostedHeaders(res: Response): void {
  res.setHeader(...NOINDEX);
  res.setHeader('Content-Security-Policy', PORTAL_CSP);
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

/** Shared paths a hosted portal page still needs: its script, its assets and its help page. */
const PAGE_PATHS = [/^\/mock\/ui\.js$/, /^\/mock\/assets\//, /^\/mock\/help$/];

/** The one test endpoint a hosted copy keeps, and the only host it answers on. */
const OUTBOX = { path: '/mock/outbox', host: HOSTS.radmd };

/** Plain-text answers a hosted copy gives itself. */
const OWN: Record<string, string> = {
  '/robots.txt': 'User-agent: *\nDisallow: /\n',
  '/mock/health': 'ok\n',
};

/** The host names of the portals a hosted copy serves. */
const SERVED = new Set(HOSTED_PORTALS.map((portal) => HOSTS[portal]));

/** Whether the request is for something a hosted copy does not serve: a test endpoint or the launcher. */
function refused(req: Request, path: string) {
  const host = (req.headers.host || '').split(':')[0] ?? '';
  if (path === OUTBOX.path) return host !== OUTBOX.host;
  if (path.startsWith('/mock/')) return !PAGE_PATHS.some((p) => p.test(path));
  return !SERVED.has(host);
}

/** Answers the request when a hosted copy handles or refuses it; false lets the portal routes have it. */
export function hostedGate(req: Request, res: Response, path: string): boolean {
  if (Object.hasOwn(OWN, path))
    return (res.writeHead(Status.OK, { 'content-type': 'text/plain' }).end(OWN[path]), true);
  if (!refused(req, path)) return false;
  res.writeHead(Status.NOT_FOUND, { 'content-type': 'text/plain' }).end('Not found\n');
  return true;
}
