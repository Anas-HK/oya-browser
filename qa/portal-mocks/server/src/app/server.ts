/** Composition root for the portable fixture server. */
import { createServer } from 'node:http';
import { Status } from '../core/constants.ts';
import {
  BIND,
  BodyTooLarge,
  HOSTED,
  HOSTS,
  PORT,
  TrainingAlreadySubmitted,
  esc,
  html,
  json,
  lookup,
  page,
} from '../core/index.ts';
import { trainingRequest } from './training.ts';
import { hostedGate, hostedHeaders } from './hosted.ts';
import { serveAsset } from './assets.ts';
import * as availity from '../portals/availity/index.ts';
import * as carelon from '../portals/carelon/index.ts';
import * as radmd from '../portals/radmd/index.ts';
import type { Portal, Request, Response } from '../types/index.ts';
import { LOOKUPS } from '../views/index.ts';
import { SHARED, index } from './diagnostics.ts';
/** Register supported portal implementations in one place. */
const portals: Record<Portal, { handle: (req: Request, res: Response, path: string) => Promise<boolean> }> = {
  availity,
  carelon,
  radmd,
};
/** Resolve host-specific routes while retaining a bare-host launcher. */
async function portalRequest(req: Request, res: Response, url: URL) {
  const host = (req.headers.host || '').split(':')[0];
  const portal = (Object.keys(HOSTS) as Portal[]).find((key) => HOSTS[key] === host);
  if (!portal) {
    index(req, res);
    return;
  }
  if (!(await portals[portal].handle(req, res, url.pathname)))
    html(res, page('Not found', '', '<h1>Page not found</h1>'), Status.NOT_FOUND);
}
/** Shared test endpoints and assets are dispatched before portal routes. */
async function dispatch(req: Request, res: Response) {
  const url = new URL(req.url || '/', 'http://fixture'),
    key = `${req.method} ${url.pathname}`;
  if (req.method === 'GET' && url.pathname.startsWith('/mock/assets/')) return serveAsset(res, url.pathname);
  const shared = lookup(SHARED, key);
  if (shared) return shared(req, res, url);
  const search = lookup(LOOKUPS, /^\/lookup\/(\w+)$/.exec(url.pathname)?.[1] ?? '');
  if (search) return json(res, search(url.searchParams.get('q') || ''));
  return portalRequest(req, res, url);
}
/** Gate hosted endpoints before routing the request under its portal identity. */
async function route(req: Request, res: Response) {
  const url = new URL(req.url || '/', 'http://fixture');
  if (HOSTED && hostedGate(req, res, url.pathname)) return;
  if (!url.pathname.startsWith('/showcase/')) return dispatch(req, res);
  url.hostname = (req.headers.host || '').split(':')[0] || 'fixture';
  return trainingRequest(req, res, url, () => dispatch(req, res));
}

/** Translate fixture limits and unexpected errors at the HTTP boundary. */
function reportError(res: Response, error: unknown) {
  if (error instanceof BodyTooLarge)
    return res
      .writeHead(Status.TOO_LARGE, { connection: 'close' })
      .end('This file or form exceeds the training portal limit.');
  if (error instanceof TrainingAlreadySubmitted)
    return res.writeHead(Status.CONFLICT).end('This training request has already been submitted.');
  console.error(error);
  if (!res.headersSent) errorPage(res, error);
}

/** Boundary errors become a visible fixture failure without crashing the listener. */
function handle(req: Request, res: Response) {
  if (HOSTED) hostedHeaders(res);
  return route(req, res).catch((error: unknown) => reportError(res, error));
}
const server = createServer((req, res) => void handle(req, res));
server.listen(PORT, BIND, () => console.log(`[portal] listening on port ${PORT}`));

/** Render the escaped boundary error without exposing stack traces to the page. */
function errorPage(res: Response, error: unknown): void {
  const detail = esc(error instanceof Error ? error.message : 'Unknown error');
  html(res, page('Error', '', `<h1>Request failed</h1><p>${detail}</p>`), Status.SERVER_ERROR);
}
