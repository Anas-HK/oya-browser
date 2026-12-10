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
import { hostedGate } from './hosted.ts';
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
/** Boundary errors become a visible fixture failure without crashing the listener. */
async function handle(req: Request, res: Response) {
  try {
    // A hosted copy refuses its test endpoints before any route sees them.
    if (HOSTED && hostedGate(req, res, new URL(req.url || '/', 'http://fixture').pathname)) return;
    const path = new URL(req.url || '/', 'http://fixture');
    if (path.pathname.startsWith('/showcase/')) {
      path.hostname = (req.headers.host || '').split(':')[0] || 'fixture';
      await trainingRequest(req, res, path, () => dispatch(req, res));
    } else await dispatch(req, res);
  } catch (error) {
    if (error instanceof BodyTooLarge) {
      res
        .writeHead(Status.TOO_LARGE, { connection: 'close' })
        .end('This file or form exceeds the training portal limit.');
      return;
    }
    if (error instanceof TrainingAlreadySubmitted) {
      res.writeHead(Status.CONFLICT).end('This training request has already been submitted.');
      return;
    }
    console.error(error);
    if (!res.headersSent) errorPage(res, error);
  }
}
const server = createServer((req, res) => void handle(req, res));
server.listen(PORT, BIND, () => console.log(`[portal] listening on port ${PORT}`));

/** Render the escaped boundary error without exposing stack traces to the page. */
function errorPage(res: Response, error: unknown): void {
  const detail = esc(error instanceof Error ? error.message : 'Unknown error');
  html(res, page('Error', '', `<h1>Request failed</h1><p>${detail}</p>`), Status.SERVER_ERROR);
}
