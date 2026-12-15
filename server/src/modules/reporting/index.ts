/** Reporting composition and route guards. Only the hosted service accepts reports. */
import { Router } from 'express';
import { userAuthMiddleware, clientAddress } from '../auth/service.ts';
import { adminOnly } from '../admin/index.ts';
import { hosted } from '../billing/config.ts';
import { HttpError, notFound } from '../../platform/errors.ts';
import { Status } from '../../platform/http-status.ts';
import { consume } from '../../platform/limits.ts';
import { audit } from '../../platform/audit.ts';
import { Reporting } from './service.ts';
export { Reporting };
export type { ActivityBatch } from './usage.ts';
export * as reportingRows from './repository.ts';
export { startCheckins } from './sender.ts';

/** Bound anonymous writes and account actions independently. */
function limit(req, res, next) {
  if (!hosted()) throw notFound('Route');
  res.set('Cache-Control', 'no-store');
  // Express accepts trailing-slash variants. They share the registered route's quota.
  const key = 'reports:' + req.route.path + ':' + (req.user?.id || clientAddress(req));
  const policy = req.route.path === '/telemetry/local-mcp-activity' ? 'usageActivity' : 'usageReport';
  if (!consume(req.user ? 'connect' : policy, key).allowed)
    throw new HttpError(Status.TOO_MANY_REQUESTS, 'Try again later.');
  next();
}

/** Project keys, impersonation and unconfirmed accounts have no enrollment rights. */
function verified(req, res, next) {
  if (!req.user?.email_confirmed_at || !req.user.id || req.impersonatedBy)
    throw new HttpError(Status.FORBIDDEN, 'Sign in to a verified account.');
  next();
}

/** Hosted authenticated accounts can manage only their own servers. */
const owner = [userAuthMiddleware, verified, limit];

/** Separate registration and desktop identity, even for an operator who uses both. */
function accounts(r: Router, s: Reporting) {
  /** GET /reporting/servers lists the account's own registrations. */
  r.get('/reporting/servers', ...owner, async (req, res) => res.json(await s.list(req.user.id)));
  /** POST /reporting/servers issues a single-purpose credential once. */
  r.post('/reporting/servers', ...owner, async (req, res) =>
    res.status(Status.CREATED).json(await s.register(req.user.id, req.body)),
  );
  /** POST /reporting/revoke invalidates future check-ins. */
  r.post('/reporting/revoke', ...owner, async (req, res) => res.json(await s.revoke(req.user.id, req.body)));
  /** POST /reporting/pairing binds verified attribution to an existing pairing. */
  r.post('/reporting/pairing', ...owner, async (req, res) => res.json(s.attach(req.user.id, req.body)));
}

/** Staff access retains administrator membership, MFA and the signed-in actor. */
function staff(r: Router, s: Reporting) {
  /** GET /admin/registrations never returns secrets or anonymous identifiers. */
  r.get('/admin/registrations', ...owner, adminOnly, async (_req, res) => res.json(await s.list()));
  /** POST /admin/reporting/suppress records the operator even on a repeated request. */
  r.post('/admin/reporting/suppress', ...owner, adminOnly, async (req, res) => {
    const { id, changed } = await s.stop(req.user.id, req.body);
    const target = { targetType: 'desktop', targetId: id, meta: { changed } };
    audit({ action: 'admin.reporting.suppress', actorUser: req.user.id, ...target, req });
    res.json({ ok: true });
  });
}

/** Mount public, rate-limited intake separately from account and support actions. */
export function reportingRoutes(s: Reporting) {
  const r = Router({ caseSensitive: true });
  accounts(r, s);
  staff(r, s);
  intake(r, s);
  return r;
}

/** Anonymous and credential-limited telemetry ingress. */
function intake(r: Router, s: Reporting) {
  /** POST /telemetry/local-mcp counts one successful initialization per installation day. */
  r.post('/telemetry/local-mcp', limit, async (req, res) =>
    res.json(await s.desktop(req.body, req.headers.authorization)),
  );
  /** POST /telemetry/local-mcp-activity accepts only bounded application measurements. */
  r.post('/telemetry/local-mcp-activity', limit, async (req, res) =>
    res.json(await s.activity(req.body, req.headers.authorization)),
  );
  registeredIntake(r, s);
}

/** Registered servers always require their own credentials. */
function registeredIntake(r: Router, s: Reporting) {
  /** POST /telemetry/registered-server accepts authenticated presence only. */
  r.post('/telemetry/registered-server', limit, async (req, res) =>
    res.json(await s.heartbeat(req.body, req.headers.authorization)),
  );
}
