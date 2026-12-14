/** Apply the same address budget before authentication at the HTTP entry point and on standalone routers. */
import type { RequestHandler } from 'express';
import { rateLimit, type RateLimitInfo } from 'express-rate-limit';
import { isPeerHop } from '../modules/control/cluster.ts';
import { MS_PER_SECOND } from '../platform/constants.ts';
import {
  ADDRESS_ADMISSION,
  LIMITS,
  UNCAPPED_PATHS,
  addressKey,
  consume,
  limitRequests,
  refuseAddress,
  resetAddress,
} from '../platform/limits.ts';

/** Express counts hits, while Oya counts the tokens left after continuous refill. */
function increment(key: string) {
  const { allowed, remaining, retryAfter } = consume('globalAddress', key);
  const burst = Math.ceil(LIMITS.globalAddress.burst);
  const totalHits = allowed ? burst - remaining : burst + 1;
  const resetTime = allowed ? undefined : new Date(Date.now() + retryAfter * MS_PER_SECOND);
  return { totalHits, resetTime };
}

/** A signed peer already paid at ingress. A second mount on the same request must also pass for free. */
function skip(req) {
  return (
    Object.hasOwn(req, ADDRESS_ADMISSION) ||
    UNCAPPED_PATHS.has(req.path) ||
    !LIMITS.globalAddress.perMinute ||
    isPeerHop(req)
  );
}

/** Express exposes the store's next retry time on the request. Never suggest retrying immediately. */
function handler(req, res) {
  const admission: RateLimitInfo = req[ADDRESS_ADMISSION];
  const seconds = Math.ceil((admission.resetTime.getTime() - Date.now()) / MS_PER_SECOND);
  refuseAddress(res, Math.max(1, seconds));
}

/** Share Oya's refill, metrics and idle cleanup without a second store or fixed window. */
export const addressCap: RequestHandler<Record<string, string>> = rateLimit({
  keyGenerator: addressKey,
  requestPropertyName: ADDRESS_ADMISSION,
  limit: () => Math.ceil(LIMITS.globalAddress.burst),
  store: {
    increment,
    resetKey: resetAddress,
    /** Every attempt counts, including rejected credentials and failed requests. */
    decrement() {},
  },
  skip,
  handler,
  legacyHeaders: false,
  standardHeaders: false,
});

/** The forwarding replica has already charged the caller for a signed hop. */
export const capRequests = (req, res, next) => (isPeerHop(req) ? next() : limitRequests(req, res, next));
