/** Bound the HTTP response wait independently of the lifetime of a browser task. */
import { RUN_REQUEST_TIMEOUT_MS } from './constants';

/** Abort a slow response so its owner can recover or report an uncertain write. */
const expire = (controller: AbortController) => controller.abort(new Error('The server took too long to respond.'));

/** Cancellation releases a stalled body read; a timed-out write is never replayed automatically. */
export async function withDeadline<T>(request: (signal: AbortSignal) => Promise<T>, parent?: AbortSignal) {
  const controller = new AbortController();
  const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  const timer = setTimeout(() => expire(controller), RUN_REQUEST_TIMEOUT_MS);
  try {
    return await request(signal);
  } finally {
    clearTimeout(timer);
  }
}
