/** portals availity: index responsibilities. */
import { randomBytes } from 'node:crypto';
import { SESSION_TOKEN_BYTES } from '../../core/constants.ts';
import { endSession, esc, html, page, redirect } from '../../core/index.ts';
import type { Handler, Request, Response } from '../../types/index.ts';
import { apiChoose, apiLogin, apiVerify, loginApp } from './authentication.ts';
import { apiOrg, authHome, home } from './home.ts';
import { inquiry, inquiryDetail } from './inquiry.ts';
import { CSS, HOME, P, SPA, header, signedIn } from './layout.ts';
import { apiNpi, apiPatient, apiRoute, apiSubmit, requestPage } from './requests.ts';

/** GET the login entry: Availity bounces it to the SPA with a fresh auth_id. */
export const toLogin = (req: Request, res: Response) =>
  redirect(
    res,
    `${SPA}#/login?auth_id=${randomBytes(SESSION_TOKEN_BYTES)
      .toString('hex')
      .replace(/(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-')}`,
  );

/** A page that exists only so the home tiles lead somewhere. */
export const placeholder = (title: string) => (req: Request, res: Response) => {
  const s = signedIn(req, res);
  if (s)
    html(
      res,
      page(
        title,
        CSS,
        `${header(s)}<div class="wrap"><h1>${esc(title)}</h1><p class="muted">Not part of the mock.</p></div>`,
      ),
    );
};

/** GET /logout. */
export const logout = (req: Request, res: Response) => (
  endSession(req, res, P),
  redirect(res, '/availity/web/public.elegant.login')
);

/** Routes by "METHOD path". */
export const ROUTES: Record<string, Handler> = {
  'GET /': toLogin,
  'GET /availity/web/public.elegant.login': toLogin,
  [`GET ${SPA}`]: loginApp,
  'POST /api/login': apiLogin,
  'POST /api/2sv/choose': apiChoose,
  'POST /api/2sv/verify': apiVerify,
  [`GET ${HOME}`]: home,
  'POST /api/org': apiOrg,
  'GET /public/apps/authorizations/': authHome,
  'GET /public/apps/authorizations/request': requestPage,
  'GET /public/apps/authorizations/inquiry': inquiry,
  'GET /public/apps/eligibility/': placeholder('Eligibility and Benefits Inquiry'),
  'GET /public/apps/claims/': placeholder('Claims & Payments'),
  'POST /api/auth/patient': apiPatient,
  'POST /api/auth/npi': apiNpi,
  'POST /api/auth/route': apiRoute,
  'POST /api/auth/submit': apiSubmit,
  'GET /logout': logout,
};
/** Handles one request for this portal; false when no route matched. */
export async function handle(req: Request, res: Response, path: string) {
  const key = `${req.method} ${path}`;
  if (Object.hasOwn(ROUTES, key)) return (await ROUTES[key](req, res), true);
  const detail = path.match(/^\/public\/apps\/authorizations\/inquiry\/([\w-]+)$/);
  if (req.method === 'GET' && detail) return (inquiryDetail(req, res, detail[1]), true);
  return false;
}
