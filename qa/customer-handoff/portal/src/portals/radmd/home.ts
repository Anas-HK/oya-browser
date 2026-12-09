/** portals radmd: home responsibilities. */
import { html, page } from '../../core/index.ts';
import type { Request, Response } from '../../types/index.ts';
import { frame, signedIn } from './layout.ts';
import { RADMD_HOME } from './public.ts';
import { radmdMenu } from './verified.ts';

/** GET /: the public home. */
export function publicHome(req: Request, res: Response) {
  html(res, page('MOCKED RadMD - Welcome', '', RADMD_HOME));
}

/** GET Main.aspx: the menu. */
export function mainPage(req: Request, res: Response) {
  const s = signedIn(req, res);
  if (s) html(res, frame('User Menu', radmdMenu(), s));
}
