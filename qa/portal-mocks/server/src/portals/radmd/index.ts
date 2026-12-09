/** RadMD routes. */
import { bodyOf, endSession, json, lookup, redirect, sessionOf } from '../../core/index.ts';
import type { Handler, Request, Response } from '../../types/index.ts';
import { findMembers } from '../../views/index.ts';
import { loginPage, loginPost, verifyPage, verifyPost } from './authentication.ts';
import { mainPage, publicHome } from './home.ts';
import { publicTrack, trackPage } from './inquiry.ts';
import { PORTAL } from './layout.ts';
import {
  apiIcd,
  apiPhysician,
  apiSubmit,
  cptPage,
  patientPage,
  patientPost,
  physicianPage,
  physicianPost,
  procedurePage,
  procedurePost,
  requestPage,
} from './requests.ts';

/** POST member search. */
export const apiMember = async (req: Request, res: Response) =>
  json(res, sessionOf(req, PORTAL)?.stage === 'in' ? findMembers(await bodyOf(req)) : []);

/** GET /logout. */
export const logout = (req: Request, res: Response) => (endSession(req, res, PORTAL), redirect(res, '/'));

/** Routes by "METHOD path". */
export const ROUTES: Record<string, Handler> = {
  'GET /': publicHome,
  'GET /RadMD/Common/Login.aspx': (req, res) => loginPage(req, res),
  'POST /RadMD/Common/Login.aspx': loginPost,
  'GET /RadMD/Common/Verify.aspx': (req, res) => verifyPage(req, res),
  'POST /RadMD/Common/Verify.aspx': verifyPost,
  'GET /RadMD/Common/Track.aspx': publicTrack,
  'GET /RadMD/Main.aspx': mainPage,
  'GET /RadMD/Common/UserMenu.aspx': mainPage,
  'GET /RadMD/AuthRequest/AuthRequestStep1.aspx': (req, res) => patientPage(req, res),
  'POST /RadMD/AuthRequest/AuthRequestStep1.aspx': patientPost,
  'GET /RadMD/AuthRequest/Physician.aspx': physicianPage,
  'POST /RadMD/AuthRequest/Physician.aspx': physicianPost,
  'GET /RadMD/AuthRequest/AuthRequestStep3.aspx': (req, res) => procedurePage(req, res),
  'POST /RadMD/AuthRequest/AuthRequestStep3.aspx': procedurePost,
  'GET /RadMD/AuthRequest/ProcedureCPT4Codes.aspx': cptPage,
  'GET /RadMD/AuthVerification/Search.aspx': trackPage,
  'GET /RadMD/Common/Logout.aspx': logout,
  'GET /RadMD/Request/Start.aspx': requestPage,
  'POST /RadMD/api/member': apiMember,
  'POST /RadMD/api/physician': apiPhysician,
  'POST /RadMD/api/icd': apiIcd,
  'POST /RadMD/api/submit': apiSubmit,
  'GET /RadMD/Track.aspx': trackPage,
  'GET /logout': logout,
};
/** Handles one request for this portal; false when no route matched. */
export async function handle(req: Request, res: Response, path: string) {
  const route = lookup(ROUTES, `${req.method} ${path}`);
  if (!route) return false;
  await route(req, res);
  return true;
}
