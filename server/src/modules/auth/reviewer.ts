/** Renewable email sign-in for an operator-provisioned, isolated marketplace review project. */
import type { Request, Response, Router } from 'express';
import { dbAuthClient } from '../../platform/db.ts';
import { HttpError } from '../../platform/errors.ts';
import { Status } from '../../platform/http-status.ts';
import { hostedDeployment } from '../../platform/license/index.ts';
import { consume } from '../../platform/limits.ts';
import { listProjects } from '../control/membership.ts';
import { isAdmin } from './admins.ts';
import { verifyCaptcha } from './captcha.ts';
import { REVIEWER_CALLBACK, REVIEWER_COOLDOWN_SECONDS, REVIEWER_EMAIL } from './constants.ts';

/** Production seams let tests verify delivery without creating accounts or sending email. */
export const reviewerDependencies = { auth: dbAuthClient, projects: listProjects, captcha: verifyCaptcha, consume };

/** Both identifiers are provisioned by an operator, never supplied by the public form. */
const configuration = () => ({ user: process.env.OYA_REVIEWER_USER_ID, project: process.env.OYA_REVIEWER_PROJECT_ID });
/** Fail closed without disclosing account, tenant or mail provider details. */
const unavailable = () => new HttpError(Status.UNAVAILABLE, 'Reviewer email sign-in is unavailable.');

/** A verified Supabase identity, whether from admin lookup, token validation, or session refresh. */
type Identity = Pick<import('@supabase/supabase-js').User, 'id' | 'email' | 'email_confirmed_at'>;

/** Only the pre-provisioned, confirmed non-administrator identity can use reviewer access. */
function designated(account: Identity | null, id: string) {
  return (
    account?.id === id && account.email === REVIEWER_EMAIL && Boolean(account.email_confirmed_at) && !isAdmin(account)
  );
}

/** Re-evaluate the same isolation rule when a link is requested and when its session is presented. */
async function isolatedAccount(account: Identity | null) {
  const { user, project } = configuration();
  if (!user || !project || !designated(account, user)) return false;
  const projects = await reviewerDependencies.projects(user);
  return projects.length === 1 && projects[0].id === project && projects[0].role === 'operator';
}

/** Neither a new session nor a still-valid JWT may gain access if the reviewer was reassigned. */
export async function checkReviewerAccess(account: Identity) {
  if (!configuration().user && !configuration().project && !hostedDeployment()) return;
  if (account.email !== REVIEWER_EMAIL && account.id !== configuration().user) return;
  if (!(await isolatedAccount(account))) throw unavailable();
}

/** On the hosted console the reviewer mailbox must be provisioned by its operator. */
export function reservedReviewerEmail(email: string) {
  return email.trim().toLowerCase() === REVIEWER_EMAIL && (hostedDeployment() || Boolean(configuration().user));
}

/** Supabase owns issuance, single use and email delivery; the API never receives the sign-in link. */
async function deliver() {
  const { user } = configuration();
  const auth = reviewerDependencies.auth();
  if (!auth || !user || !(await isolatedAccount((await auth.admin.getUserById(user)).data.user))) throw unavailable();
  const options = { shouldCreateUser: false, emailRedirectTo: REVIEWER_CALLBACK };
  const { error } = await auth.signInWithOtp({ email: REVIEWER_EMAIL, options });
  if (error?.status === Status.TOO_MANY_REQUESTS) return false;
  if (error) throw unavailable();
  return true;
}

/** The UI can retry after the stricter local or provider delivery cooldown. */
function limited(res: Response, seconds: number) {
  res.set('Retry-After', String(seconds)).status(Status.TOO_MANY_REQUESTS).json({ retryAfter: seconds });
}

/** A challenge precedes the shared mailbox cooldown so unverified requests cannot consume it. */
async function requestLink(req: Request, res: Response) {
  if (!configuration().user || !configuration().project) throw unavailable();
  if (!(await reviewerDependencies.captcha(req.body?.captcha_token)))
    throw new HttpError(Status.BAD_REQUEST, 'Complete the verification and try again.');
  const limit = reviewerDependencies.consume('reviewerEmail', REVIEWER_EMAIL);
  if (!limit.allowed) return limited(res, limit.retryAfter);
  if (!(await deliver())) return limited(res, REVIEWER_COOLDOWN_SECONDS);
  res.status(Status.ACCEPTED).json({ retryAfter: REVIEWER_COOLDOWN_SECONDS });
}

/** Only a deliberate POST can request delivery; neither account nor origin is user-selectable. */
export function reviewerRoutes(router: Router) {
  /** POST requests a new link addressed only to the configured reviewer. */
  router.post('/auth/reviewer/sign-in', requestLink);
}
