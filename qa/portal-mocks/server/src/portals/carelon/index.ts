/** Carelon ProviderPortal routes. */
import { endSession, html, lookup, redirect, sessionOf } from '../../core/index.ts';
import type { Handler, Request, Response } from '../../types/index.ts';
import {
  codePage,
  codePost,
  methodPage,
  methodPost,
  passwordPage,
  passwordPost,
  usernamePage,
  usernamePost,
} from './authentication.ts';
import { homePage, sso } from './home.ts';
import { caseDetailPage, casesPage } from './inquiry.ts';
import { PORTAL } from './layout.ts';
import { documentsPost, newOrderPage, newOrderPost, questionsPage, questionsPost, submitOrder } from './orders.ts';

/** GET /keepalive: the timeout warning's Reset. */
export const keepalive = (req: Request, res: Response) => (sessionOf(req, PORTAL), html(res, 'ok'));

/** GET /logout. */
export const logout = (req: Request, res: Response) => (endSession(req, res, PORTAL), redirect(res, '/'));

/** Routes by "METHOD path". */
export const ROUTES: Record<string, Handler> = {
  'GET /': (req, res) => usernamePage(req, res),
  'POST /': usernamePost,
  'GET /Login/Password': (req, res) => passwordPage(req, res),
  'POST /Login/Password': passwordPost,
  'GET /Login/Verify': methodPage,
  'POST /Login/Verify': methodPost,
  'GET /Login/Code': (req, res) => codePage(req, res),
  'POST /Login/Code': codePost,
  'GET /Home': homePage,
  'GET /sso': sso,
  'GET /Order/New': (req, res) => newOrderPage(req, res),
  'POST /Order/New': newOrderPost,
  'GET /Order/Questions': questionsPage,
  'POST /Order/Questions': questionsPost,
  'POST /Order/Documents': documentsPost,
  'POST /Order/Submit': submitOrder,
  'GET /Cases': casesPage,
  'GET /keepalive': keepalive,
  'GET /logout': logout,
};
/** Handles one request for this portal; false when no route matched. */
export async function handle(req: Request, res: Response, path: string) {
  const route = lookup(ROUTES, `${req.method} ${path}`);
  if (route) return (await route(req, res), true);
  const ref = /^\/Cases\/([\w-]+)$/.exec(path)?.[1];
  if (req.method === 'GET' && ref) return (caseDetailPage(req, res, ref), true);
  return false;
}
