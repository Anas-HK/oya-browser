/** portals carelon: index responsibilities. */
import { endSession, html, redirect, sessionOf } from '../../core/index.ts';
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
import { P } from './layout.ts';
import { documentsPost, newOrderPage, newOrderPost, questionsPage, questionsPost, submitOrder } from './orders.ts';

/** GET /keepalive: the timeout warning's Reset. */
export const keepalive = (req: Request, res: Response) => (sessionOf(req, P), html(res, 'ok'));

/** GET /logout. */
export const logout = (req: Request, res: Response) => (endSession(req, res, P), redirect(res, '/'));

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
  const key = `${req.method} ${path}`;
  if (Object.hasOwn(ROUTES, key)) return (await ROUTES[key](req, res), true);
  const detail = path.match(/^\/Cases\/([\w-]+)$/);
  if (req.method === 'GET' && detail) return (caseDetailPage(req, res, detail[1]), true);
  return false;
}
