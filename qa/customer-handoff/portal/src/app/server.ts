/** Composition root for the portable fixture server. */
import { createServer } from 'node:http';
import { Status } from '../core/constants.ts';
import { HOSTS, PORT, esc, html, json, page } from '../core/index.ts';
import { serveAsset } from '../http/assets.ts';
import * as availity from '../portals/availity/index.ts';
import * as carelon from '../portals/carelon/index.ts';
import * as radmd from '../portals/radmd/index.ts';
import type { Request, Response } from '../types/index.ts';
import { LOOKUPS } from '../views/index.ts';
import { SHARED, index } from './diagnostics.ts';
/** Register supported portal implementations in one place. */
const portals: Record<string, { handle: (req: Request, res: Response, path: string) => Promise<boolean> }> = {
  availity,
  carelon,
  radmd,
};
/** Resolve host-specific routes while retaining a bare-host launcher. */
async function portalRequest(req: Request, res: Response, url: URL) {
  const portal = Object.keys(HOSTS).find((key) => HOSTS[key] === (req.headers.host || '').split(':')[0]);
  if (!portal) return index(req, res);
  if (!(await portals[portal].handle(req, res, url.pathname)))
    html(res, page('Not found', '', '<h1>Page not found</h1>'), Status.NOT_FOUND);
}
/** Shared test endpoints and assets are dispatched before portal routes. */
async function dispatch(req: Request, res: Response) {
  const url = new URL(req.url || '/', 'http://fixture'),
    key = `${req.method} ${url.pathname}`;
  if (req.method === 'GET' && url.pathname.startsWith('/mock/assets/')) return serveAsset(res, url.pathname);
  if (Object.hasOwn(SHARED, key)) return SHARED[key](req, res, url);
  const [, lookup] = url.pathname.match(/^\/lookup\/(\w+)$/) || [];
  if (lookup && Object.hasOwn(LOOKUPS, lookup)) return json(res, LOOKUPS[lookup](url.searchParams.get('q') || ''));
  return portalRequest(req, res, url);
}
/** Boundary errors become a visible fixture failure without crashing the listener. */
async function handle(req: Request, res: Response) {
  try {
    await dispatch(req, res);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) errorPage(res, error);
  }
}
const server = createServer(handle);
server.listen(PORT, process.env.MOCK_BIND || '127.0.0.1', () => console.log(`[portal] listening on port ${PORT}`));

/** Render the escaped boundary error without exposing stack traces to the page. */
function errorPage(res: Response, error: unknown): void {
  const detail = esc(error instanceof Error ? error.message : 'Unknown error');
  html(res, page('Error', '', `<h1>Request failed</h1><p>${detail}</p>`), Status.SERVER_ERROR);
}
