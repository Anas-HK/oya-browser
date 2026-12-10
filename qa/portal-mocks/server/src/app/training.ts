/** Dispatch only fictional workflow routes inside an isolated, time-limited practice run. */
import { isIP } from 'node:net';
import {
  TRUST_INGRESS_IP,
  HOSTS,
  inTraining,
  lookupTraining,
  newTraining,
  redirect,
  trainingSubmitted,
} from '../core/index.ts';
import { Status } from '../core/constants.ts';
import type { Portal, Request, Response } from '../types/index.ts';

/** Start at each portal's recognizable workspace after sign-in. */
const entries = { availity: '/public/apps/home/', carelon: '/Home', radmd: '/RadMD/Main.aspx' };
/** Only the workflow portion of each fixture can receive a practice identity. */
const routes = {
  availity: /^\/(?:public\/apps\/(?:authorizations|home)(?:\/|$)|api\/(?:org$|auth\/(?:patient|npi|route|submit)$))/,
  carelon: /^\/(?:Home$|Order\/(?:New|Questions|Documents|Submit)$|Cases(?:\/[\w-]+)?$|keepalive$)/,
  radmd:
    /^\/RadMD\/(?:Main\.aspx$|Common\/(?:Track|UserMenu)\.aspx$|AuthRequest\/|AuthVerification\/|Request\/|api\/|Track\.aspx$)/,
};
/** Shared assets, typeaheads and client-side controls contain only synthetic public fixture data. */
const shared = /^\/(?:mock\/(?:assets\/[\w.-]+|ui\.js|help)|lookup\/\w+)$/;
/** Unknown or expired practice runs never fall through to the signed-in fixture. */
const missing = (res: Response) =>
  res.writeHead(Status.NOT_FOUND).end('Training session unavailable. Start the showcase again.');

/** The trusted ingress writes a single client address. Direct listeners key limits to the socket. */
export function trainingPeer(req: Request, trusted = TRUST_INGRESS_IP) {
  const address = req.headers['x-real-ip'];
  return trusted && typeof address === 'string' && isIP(address) ? address : req.socket.remoteAddress || 'local';
}

/** Create a practice workspace or explain that the fixture has reached its limit. */
function startTraining(req: Request, res: Response, portal: Portal) {
  const prefix = newTraining(portal, trainingPeer(req));
  return prefix
    ? redirect(res, prefix + entries[portal])
    : res.writeHead(Status.TOO_MANY).end('Training is busy. Try again in a minute.');
}

/** A practice URL always dispatches under its own identity, ignoring any ordinary login. */
export async function trainingRequest(req: Request, res: Response, url: URL, dispatch: () => Promise<unknown>) {
  const portal = (Object.keys(HOSTS) as Portal[]).find((p) => HOSTS[p] === url.hostname);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (!portal) return missing(res);
  if (url.pathname === '/showcase/start' && req.method === 'GET') return startTraining(req, res, portal);
  return runTraining(req, res, url, portal, dispatch);
}

/** Only permitted routes may use an active training identity from the same portal. */
function runTraining(req: Request, res: Response, url: URL, portal: Portal, dispatch: () => Promise<unknown>) {
  const [, , token = '', ...parts] = url.pathname.split('/');
  const path = '/' + parts.join('/');
  const trial = lookupTraining(token, portal);
  if (!trial || !(routes[portal].test(path) || shared.test(path))) return missing(res);
  req.url = path + url.search;
  return inTraining(trial, () => (req.method === 'POST' && trainingSubmitted() ? missing(res) : dispatch()));
}
