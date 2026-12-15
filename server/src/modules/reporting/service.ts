/** Verified accounts can register new identities, never claim an anonymous installation. */
import { createHash, randomBytes } from 'node:crypto';
import { HttpError, notFound } from '../../platform/errors.ts';
import { Status } from '../../platform/http-status.ts';
import { openText, sealText } from '../../platform/secrets.ts';
import { attachProof } from '../pairing/service.ts';
import { DAY_LENGTH, DAY_MS, KEY, PAGE, PROOF_LIFETIME, PROOF_SCOPE, SECRET_BYTES } from './constants.ts';
import { fields, label, reading, requireValid, uuid } from './validation.ts';
import { validActivity } from './usage.ts';
import type { track } from '../telemetry/index.ts';
import type * as repository from './repository.ts';

/** The account and usage service can emit only these kinds of report. */
type ReportingEvents = Pick<typeof track, 'localMcpConnected' | 'registeredServerCheckedIn' | 'localActivity'>;

/** Only a digest is retained after the one-time display. */
const digest = (key: string) => createHash('sha256').update(key).digest('hex');

/** Lexical day comparisons are always UTC. */
const day = (ms: number) => new Date(ms).toISOString().slice(0, DAY_LENGTH);

/** A malformed, expired or rotated ticket cannot identify a user. */
function account(proof: string, now: number): string | null {
  if (!/^Bearer [a-zA-Z0-9+/=]{1,512}$/.test(proof)) return null;
  try {
    const ticket = openText(PROOF_SCOPE, proof.slice('Bearer '.length));
    return ticket.expires > now && typeof ticket.user === 'string' ? ticket.user : null;
  } catch {
    return null;
  }
}

/** Mutations and the independent receiver share the same storage and time source. */
export class Reporting {
  /** Storage is resolved only when an operation needs it. */
  private readonly repo: typeof repository;
  /** Wall clock shared by admission, expiry, and audit metadata. */
  private readonly now: () => number;
  /** Events receive only the admitted identity and allowlisted measurements. */
  private readonly events: ReportingEvents;

  /** Dependencies come from the application composition root. */
  constructor(repo: typeof repository, now: () => number, events: ReportingEvents) {
    this.repo = repo;
    this.now = now;
    this.events = events;
  }

  /** A short-lived proof rides only on a live, single-use pairing code. */
  attach(user: string, body) {
    fields(body, 'code');
    requireValid(typeof body.code === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(body.code));
    const proof = sealText(PROOF_SCOPE, { user, expires: this.now() + PROOF_LIFETIME });
    if (!attachProof(body.code, proof)) throw notFound('Pairing');
    return { ok: true };
  }

  /** Never include the proof, operator or installation id on a signed-in event. */
  async desktop(body, authorization = '') {
    fields(body, 'id');
    const id = uuid(body.id),
      now = this.now();
    const verified = await this.verified(authorization, now);
    const { fresh, stopped } = await this.repo.admit(id, day(now), day(now - DAY_MS));
    if (fresh && !stopped) this.events.localMcpConnected(id, verified);
    return { stopped };
  }

  /** Verify proof at intake. Client-provided account fields are never trusted. */
  private async verified(authorization: string, now: number) {
    const user = account(authorization, now);
    return user && (await this.repo.profile(user)) ? user : null;
  }

  /** A separate path lets existing desktops keep the once-daily contract unchanged. */
  async activity(body, authorization = '') {
    requireValid(validActivity(body));
    const id = uuid(body.id);
    const user = await this.verified(authorization, this.now());
    const stopped = await this.repo.stopped(id);
    if (!stopped) this.events.localActivity(id, user, body);
    return { stopped };
  }

  /** Store the reason alongside the first staff member to act. */
  async stop(actor: string, body) {
    fields(body, 'id', 'reason');
    const id = uuid(body.id);
    const reason = label(body.reason, 'reason');
    const changed = await this.repo.suppress(id, actor, reason, new Date(this.now()).toISOString());
    return { id, changed: !!changed };
  }

  /** Staff see the current operator profile. Account views are always owner scoped. */
  async list(user?: string) {
    const rows = await this.repo.list(user);
    if (user) return rows;
    const users = new Set(rows.map((row) => row.operator));
    const profiles = await Promise.all(Array.from(users, (id) => this.repo.profile(id)));
    const email = new Map(profiles.filter(Boolean).map((profile) => [profile.id, profile.email]));
    return rows.map((row) => ({ ...row, operator: email.get(row.operator) || row.operator }));
  }

  /** The caller's random request ID prevents a retry from creating a second credential. */
  async register(user_id: string, body) {
    fields(body, 'name', 'id');
    const details = await this.details(user_id, body);
    const credential = 'oya_report_' + randomBytes(SECRET_BYTES).toString('base64url');
    const row = { ...details, digest: digest(credential) };
    if (!(await this.repo.register(row)))
      throw new HttpError(Status.CONFLICT, 'Registration already exists. Refresh the list.');
    return { credential };
  }

  /** Bound registrations per account so every credential remains available to revoke. */
  private async details(user_id: string, body) {
    const name = label(body.name, 'name'),
      id = uuid(body.id);
    if ((await this.repo.list(user_id)).length >= PAGE)
      throw new HttpError(Status.CONFLICT, 'Contact support to register more servers.');
    return { id, user_id, name, created_at: new Date(this.now()).toISOString() };
  }

  /** Revocation is immediate and cannot remove another operator's credential. */
  async revoke(user: string, body) {
    fields(body, 'id');
    if (!(await this.repo.revoke(uuid(body.id), user, new Date(this.now()).toISOString())))
      throw notFound('Registration');
    return { ok: true };
  }

  /** A report authenticates the credential only. It conveys no license or account access. */
  async heartbeat(body, authorization = '') {
    const { version, browsers } = reading(body);
    const key = authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length) : '';
    if (!KEY.test(key)) throw new HttpError(Status.UNAUTHORIZED, 'Invalid reporting credential.');
    const sampledAt = new Date(this.now()).toISOString();
    const id = await this.repo.sample(digest(key), version, browsers, sampledAt);
    if (id) this.events.registeredServerCheckedIn(id, { version, browsers }, sampledAt);
    return { stopped: !id };
  }
}
