/**
 * Rate limits and quotas, enforced.
 *
 * Rate limits are token buckets: O(1) per check, no timers, no sweep. A bucket
 * is created lazily and reclaimed once it has been full and idle, so 5k keys
 * do not leak 5k live objects.
 *
 * Quotas are point-in-time ceilings answered from live state (how many
 * browsers does this key have right now) or from usage.js (how much has it
 * spent this hour).
 *
 * Every limit is configurable; setting one to 0 or false disables it.
 */

import { createHash } from 'node:crypto';
import { metrics } from './metrics.ts';
import { clientAddress } from './client-address.ts';
import * as usage from './usage.ts';
import { Status } from './http-status.ts';
import {
  BEARER_PREFIX_LENGTH,
  DEFAULT_AGENT_CHALLENGES_PER_MIN,
  DEFAULT_AGENT_SIGNUPS_PER_DAY,
  DEFAULT_INSTALL_PINGS_PER_HOUR,
  DEFAULT_LOGINS_PER_HOUR,
  DEFAULT_CONSOLE_ACCESS_PER_MIN,
  MINUTES_PER_DAY,
  MINUTES_PER_HOUR,
  DEFAULT_CHAT_BURST,
  DEFAULT_TRANSLATE_PER_MIN,
  DEFAULT_TRANSLATE_BURST,
  DEFAULT_CHAT_PER_MIN,
  DEFAULT_CHAT_TOKENS_PER_HOUR,
  DEFAULT_COMMANDS_BURST,
  DEFAULT_COMMANDS_PER_MIN,
  REPORTS_PER_ADDRESS_PER_HOUR,
  ACTIVITY_BATCHES_PER_MINUTE,
  DEFAULT_CONNECT_BURST,
  DEFAULT_CONNECT_PER_MIN,
  DEFAULT_MAX_BROWSERS,
  DEFAULT_PROVISION_BURST,
  DEFAULT_PROVISION_PER_MIN,
  DEFAULT_REQUESTS_PER_ADDRESS_PER_MIN,
  DEFAULT_REQUESTS_PER_MIN,
  DEFAULT_SANDBOXES_PER_HOUR,
  LIMIT_SWEEP_MS,
  MS_PER_MINUTE,
  SECONDS_PER_MINUTE,
} from './constants.ts';

/** A non-negative number from the environment; `false` means 0 (disabled), anything unparseable means the fallback. */
const num = (name, fallback) => {
  if (process.env[name] === 'false') return 0;
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v >= 0 ? v : fallback;
};

/** A fractional rate still needs room for one whole challenge. */
const challengesPerMinute = num('OYA_LIMIT_AGENT_CHALLENGES_PER_MIN', DEFAULT_AGENT_CHALLENGES_PER_MIN);

/** perMinute 0 disables the limit. burst defaults to one minute's worth. */
export const LIMITS = {
  // One delivery attempt per minute for the mailbox, independent of callers' addresses.
  reviewerEmail: { perMinute: 1, burst: 1 },
  // Every /api and /mcp request, keyed by caller: the cap a runaway client hits, whatever the route.
  global: {
    perMinute: num('OYA_LIMIT_REQUESTS_PER_MIN', DEFAULT_REQUESTS_PER_MIN),
    burst: num('OYA_LIMIT_REQUESTS_PER_MIN', DEFAULT_REQUESTS_PER_MIN),
  },
  // Every /api and /mcp request, keyed by address and checked first, so invented tokens cannot dodge the cap above.
  globalAddress: {
    perMinute: num('OYA_LIMIT_REQUESTS_PER_ADDRESS_PER_MIN', DEFAULT_REQUESTS_PER_ADDRESS_PER_MIN),
    burst: num('OYA_LIMIT_REQUESTS_PER_ADDRESS_PER_MIN', DEFAULT_REQUESTS_PER_ADDRESS_PER_MIN),
  },
  command: {
    perMinute: num('OYA_LIMIT_COMMANDS_PER_MIN', DEFAULT_COMMANDS_PER_MIN),
    burst: num('OYA_LIMIT_COMMANDS_BURST', DEFAULT_COMMANDS_BURST),
  },
  chat: {
    perMinute: num('OYA_LIMIT_CHAT_PER_MIN', DEFAULT_CHAT_PER_MIN),
    burst: num('OYA_LIMIT_CHAT_BURST', DEFAULT_CHAT_BURST),
  },
  // Its own bucket: a page that reloads itself on a translating tab must not starve the project's agent runs.
  translate: {
    perMinute: num('OYA_LIMIT_TRANSLATE_PER_MIN', DEFAULT_TRANSLATE_PER_MIN),
    burst: num('OYA_LIMIT_TRANSLATE_BURST', DEFAULT_TRANSLATE_BURST),
  },
  provision: {
    perMinute: num('OYA_LIMIT_PROVISION_PER_MIN', DEFAULT_PROVISION_PER_MIN),
    burst: num('OYA_LIMIT_PROVISION_BURST', DEFAULT_PROVISION_BURST),
  },
  connect: {
    perMinute: num('OYA_LIMIT_CONNECT_PER_MIN', DEFAULT_CONNECT_PER_MIN),
    burst: num('OYA_LIMIT_CONNECT_BURST', DEFAULT_CONNECT_BURST),
  },
  // Allow multiple desktop installations behind a single public address.
  usageActivity: { perMinute: ACTIVITY_BATCHES_PER_MINUTE, burst: ACTIVITY_BATCHES_PER_MINUTE },
  usageReport: {
    perMinute: REPORTS_PER_ADDRESS_PER_HOUR / MINUTES_PER_HOUR,
    burst: REPORTS_PER_ADDRESS_PER_HOUR,
  },
  // Keyed by caller address: a self-hosted server pings once a day, so a few an hour is plenty.
  installPing: {
    perMinute: DEFAULT_INSTALL_PINGS_PER_HOUR / MINUTES_PER_HOUR,
    burst: DEFAULT_INSTALL_PINGS_PER_HOUR,
  },
  // Keyed by the email being signed in to, so guessing one account's password is slow from any number of addresses.
  login: {
    perMinute: num('OYA_LIMIT_LOGINS_PER_HOUR', DEFAULT_LOGINS_PER_HOUR) / MINUTES_PER_HOUR,
    burst: num('OYA_LIMIT_LOGINS_PER_HOUR', DEFAULT_LOGINS_PER_HOUR),
  },
  // Keyed by user and project: a console tab stuck renewing must not flood the control store with credentials.
  consoleAccess: {
    perMinute: num('OYA_LIMIT_CONSOLE_ACCESS_PER_MIN', DEFAULT_CONSOLE_ACCESS_PER_MIN),
    burst: num('OYA_LIMIT_CONSOLE_ACCESS_PER_MIN', DEFAULT_CONSOLE_ACCESS_PER_MIN),
  },
  // Puzzle requests consume their own allowance before any proof of work is performed.
  agentChallenge: { perMinute: challengesPerMinute, burst: Math.max(1, challengesPerMinute) },
  // Keyed by caller address, not key: new agent keys per address, a day's worth at most.
  agentSignup: {
    perMinute: num('OYA_LIMIT_AGENT_SIGNUPS_PER_DAY', DEFAULT_AGENT_SIGNUPS_PER_DAY) / MINUTES_PER_DAY,
    burst: num('OYA_LIMIT_AGENT_SIGNUPS_PER_DAY', DEFAULT_AGENT_SIGNUPS_PER_DAY),
  },
};

/** Point-in-time ceilings per key; 0 disables one. */
export const QUOTAS = {
  browsers: num('OYA_QUOTA_MAX_BROWSERS', DEFAULT_MAX_BROWSERS),
  chatTokensPerHour: num('OYA_QUOTA_CHAT_TOKENS_HOUR', DEFAULT_CHAT_TOKENS_PER_HOUR),
  sandboxesPerHour: num('OYA_QUOTA_SANDBOXES_HOUR', DEFAULT_SANDBOXES_PER_HOUR),
};

const buckets = new Map(); // `${limit}:${key}` -> { tokens, updated }

/** Tops a bucket up for the time since it was last touched, capped at its burst. */
function refill(entry, cfg, now) {
  // Multiply before dividing so a partial minute does not round a one-second retry up to two.
  const earned = ((now - entry.updated) * cfg.perMinute) / MS_PER_MINUTE;
  entry.tokens = Math.min(cfg.burst, entry.tokens + earned);
  entry.updated = now;
}

/**
 * Consume one token.
 * @returns {{allowed: boolean, limit: number, remaining: number, retryAfter: number}}
 */
export function consume(name, key, cost = 1) {
  const cfg = LIMITS[name];
  if (!cfg || !cfg.perMinute || !key) return { allowed: true, limit: 0, remaining: Infinity, retryAfter: 0 };
  const entry = bucketFor(`${name}:${key}`, cfg);
  if (entry.tokens < cost) return refuse(name, key, cfg, cost - entry.tokens);
  entry.tokens -= cost;
  return { allowed: true, limit: cfg.perMinute, remaining: Math.floor(entry.tokens), retryAfter: 0 };
}

/** The bucket for this limit and key, created full on first use and refilled otherwise. */
function bucketFor(id, cfg) {
  const now = Date.now();
  let entry = buckets.get(id);
  if (!entry) {
    entry = { tokens: cfg.burst, updated: now };
    buckets.set(id, entry);
  } else refill(entry, cfg, now);
  return entry;
}

/** A refused consume: counted, and told how long until `shortfall` tokens have refilled. */
function refuse(name, key, cfg, shortfall) {
  const retryAfter = Math.ceil((shortfall / cfg.perMinute) * SECONDS_PER_MINUTE);
  metrics.rateLimited.inc({ limit: name });
  // An anonymous puzzle caller has no billing account. Keep only the aggregate metric after its bucket expires.
  if (name !== 'agentChallenge') usage.record(key, 'rate_limited');
  return { allowed: false, limit: cfg.perMinute, remaining: 0, retryAfter: Math.max(1, retryAfter) };
}

/**
 * Check a ceiling. `current` is supplied by the caller so this module does not
 * reach into the registry and create a cycle.
 * @returns {{allowed: boolean, quota: number, current: number}}
 */
export function checkQuota(name, key, current) {
  const quota = QUOTAS[name];
  if (!quota) return { allowed: true, quota: 0, current };
  const allowed = current < quota;
  if (!allowed) {
    metrics.quotaExceeded.inc({ quota: name });
    usage.record(key, 'quota_denied');
  }
  return { allowed, quota, current };
}

/** Hourly spend ceilings, answered from this key's usage bucket. */
export function checkHourly(name, key) {
  const u = usage.current(key);
  if (name === 'chatTokensPerHour') {
    return checkQuota(name, key, (u.chat_input_tokens || 0) + (u.chat_output_tokens || 0));
  }
  if (name === 'sandboxesPerHour') return checkQuota(name, key, u.sandboxes_created || 0);
  return { allowed: true, quota: 0, current: 0 };
}

/** Express helper: applies a rate limit and answers with standard headers. */
export function enforce(name) {
  return (req, res, next) =>
    answer(name, consume(name, req.headers.authorization?.slice(BEARER_PREFIX_LENGTH) || ''), res, next);
}

/**
 * The cap on every /api and /mcp request, mounted before authentication. It keys by a digest
 * of the token, never the token: an unauthenticated caller could otherwise make each random
 * multi-kilobyte header a key held in memory. A caller without a token is keyed by address.
 */
export function limitRequests(req, res, next) {
  if (uncappedProbe(req)) return next();
  if (!Object.hasOwn(req, ADDRESS_ADMISSION)) {
    const byAddress = consume('globalAddress', addressKey(req));
    if (!byAddress.allowed) return answer('globalAddress', byAddress, res, next);
  }
  if (!LIMITS.global.perMinute) return next();
  answer('global', consume('global', requestKey(req)), res, next);
}

/** Paths under /api that probes and scrapers poll without a token: a 429 there would restart a healthy pod. */
export const UNCAPPED_PATHS = new Set(['/health', '/metrics']);

/** A browser ID under /mcp can have the same name as a probe. Only probe reads are free. */
export function uncappedProbe(req) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  return (!req.baseUrl || req.baseUrl.toLowerCase() === '/api') && UNCAPPED_PATHS.has(req.path);
}

/** Express records address admission on the request itself, never in a client-supplied header. */
export const ADDRESS_ADMISSION = 'oyaAddressLimit';

/** The same address bucket protects the full stack and routers mounted independently. */
export const addressKey = (req) => `a:${clientAddress(req)}`;

/** Reset only the address bucket requested by the Express store. */
export function resetAddress(key: string) {
  buckets.delete(`globalAddress:${key}`);
}

/** Keep the same refusal and headers whether admission happened at the app or a route. */
export function refuseAddress(res, retryAfter: number) {
  const limit = LIMITS.globalAddress.perMinute;
  answer('globalAddress', { allowed: false, limit, remaining: 0, retryAfter }, res, undefined);
}

/** Who a request counts against: its token's digest, or its address when it carries none. */
function requestKey(req) {
  const token = req.headers.authorization?.slice(BEARER_PREFIX_LENGTH);
  return token ? `t:${createHash('sha256').update(token).digest('hex')}` : `a:${clientAddress(req)}`;
}

/** Sets the standard rate-limit headers, then passes the request on or answers 429. */
function answer(name, result, res, next) {
  res.set('RateLimit-Limit', String(result.limit));
  res.set('RateLimit-Remaining', String(Number.isFinite(result.remaining) ? result.remaining : 0));
  if (result.allowed) return next();
  tooManyRequests(res, name, result);
}

/** What the request cap's buckets are called in a 429: a client reads the message, and the bucket names are ours. */
const SHOWN_AS = { global: 'requests', globalAddress: 'requests from this address' };

/** Answer 429 with when to retry. */
function tooManyRequests(res, name, result) {
  res.set('Retry-After', String(result.retryAfter));
  res.status(Status.TOO_MANY_REQUESTS).json({
    error: `Rate limit exceeded for ${Object.hasOwn(SHOWN_AS, name) ? SHOWN_AS[name] : name}`,
    limit: result.limit,
    retryAfter: result.retryAfter,
  });
}

/** What this key is currently allowed, without consuming anything. */
export function status(key) {
  const now = Date.now();
  const out = {};
  for (const [name, cfg] of Object.entries(LIMITS)) out[name] = limitStatus(name, key, cfg, now);
  return { limits: out, quotas: QUOTAS };
}

/** One limit's standing for a key: its rate, burst and tokens left, or disabled. */
function limitStatus(name, key, cfg, now) {
  if (!cfg.perMinute) return { limit: 0, remaining: Infinity, disabled: true };
  const entry = buckets.get(`${name}:${key}`);
  if (entry) refill(entry, cfg, now);
  return { limit: cfg.perMinute, burst: cfg.burst, remaining: Math.floor(entry ? entry.tokens : cfg.burst) };
}

/**
 * Reclaim buckets that are full (nothing owed) and idle. Full means the key
 * has spent nothing recently, so dropping it loses no state.
 */
function sweepBuckets() {
  const now = Date.now();
  for (const [id, entry] of buckets) sweepBucket(id, entry, now);
}

/**
 * Drop one bucket if its limit is gone, or if it is full and idle past the
 * sweep interval. Judged without touching the bucket: refill() stamps
 * `updated`, which made every bucket look freshly used, so none was ever
 * reclaimed and the map kept a bucket for every sign-in email and caller
 * address the server had ever seen.
 */
function sweepBucket(id, entry, now) {
  const cfg = LIMITS[id.slice(0, id.indexOf(':'))];
  if (!cfg) {
    buckets.delete(id);
    return;
  }
  const idle = now - entry.updated;
  const full = entry.tokens + (idle / MS_PER_MINUTE) * cfg.perMinute >= cfg.burst;
  if (full && idle > LIMIT_SWEEP_MS) buckets.delete(id);
}

const sweep = setInterval(sweepBuckets, LIMIT_SWEEP_MS);
sweep.unref?.();

/** Test hook. */
export function reset() {
  buckets.clear();
}

/** Test hook: one sweep, now. */
export const sweepNow = () => sweepBuckets();

/** Test hook: how many buckets are held. */
export const heldBuckets = () => buckets.size;

/** Test hook: the ids of the buckets held, to check what they are keyed by. */
export const heldBucketIds = () => [...buckets.keys()];
