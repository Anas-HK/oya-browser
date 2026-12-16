/** Private single-use rendezvous in a fresh Linux worker. No network listener. */
export const CLAIM_DIR = '/tmp/oya-warm';
/** Kubernetes checks this socket before routing a claim to the pod. */
export const CLAIM_SOCKET = 'claim.sock';
/** A stalled delivery burns this worker instead of keeping a partial credential. */
export const DELIVERY_MS = 5000;
/** Bound the in-memory credential message independently of the sender. */
export const MAX_CLAIM_BYTES = 65536;
/** Only the browser's user can enter the rendezvous directory. */
export const OWNER_ONLY = 0o700;
/** Time conversion for the lifetime that starts on assignment. */
export const MINUTE_MS = 60_000;
/** Node timers cannot represent longer delays. The pod deadline is a second limit. */
export const MAX_TIMER_MS = 2_147_483_647;
