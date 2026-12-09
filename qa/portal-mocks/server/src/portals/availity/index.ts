/** Availity Essentials routes. */
import { randomBytes } from 'node:crypto';
import { SESSION_TOKEN_BYTES } from '../../core/constants.ts';
import { endSession, esc, html, lookup, page, redirect } from '../../core/index.ts';
import type { Handler, Request, Response } from '../../types/index.ts';
import { apiChoose, apiLogin, apiVerify, loginApp } from './authentication.ts';
import { apiOrg, authHome, home } from './home.ts';
import { inquiry, inquiryDetail } from './inquiry.ts';
import { CSS, HOME, PORTAL, SPA, header, signedIn } from './layout.ts';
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
  endSession(req, res, PORTAL),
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
  const route = lookup(ROUTES, `${req.method} ${path}`);
  if (route) return (await route(req, res), true);
  const ref = /^\/public\/apps\/authorizations\/inquiry\/([\w-]+)$/.exec(path)?.[1];
  if (req.method === 'GET' && ref) return (inquiryDetail(req, res, ref), true);
  return false;
}
