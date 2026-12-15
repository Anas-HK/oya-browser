/** An enrolled server sends an independent aggregate snapshot, without touching licensing. */
import { OUTBOUND_TIMEOUT_MS } from '../../platform/constants.ts';
import { usageReporter } from './usage.ts';
import { DAY_MS, KEY, registration, STARTUP_GRACE_MS } from './constants.ts';

/** Startup never waits for this optional check-in. A revoked key stops its timer. */
export function startCheckins(version: string, count: () => number, send = fetch) {
  const key = registration();
  if (!key || !KEY.test(key) || !version) return () => {};
  const close = new AbortController();
  const run = () => void report(key, version, count(), close, send);
  scheduleCheckins(run, close.signal);
  return () => close.abort();
}

/** Sample after reconnects, then daily. Even a shutdown during startup cancels both timers. */
function scheduleCheckins(run: () => void, signal: AbortSignal) {
  const first = setTimeout(run, STARTUP_GRACE_MS).unref();
  const timer = setInterval(run, DAY_MS).unref();
  const cancel = () => {
    clearTimeout(first);
    clearInterval(timer);
  };
  signal.addEventListener('abort', cancel, { once: true });
}

/** No backlog, no redirect and no logging of a key on failure. */
async function report(key: string, version: string, count: number, close: AbortController, send: typeof fetch) {
  const signal = AbortSignal.any([close.signal, AbortSignal.timeout(OUTBOUND_TIMEOUT_MS)]);
  try {
    if ((await usageReporter(send).server(key, version, count, signal)).stopped) close.abort();
  } catch {
    // A later daily check-in is independent of a failed one.
  }
}
