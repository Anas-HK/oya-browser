/**
 * The two passes have different clocks.
 *
 * The LLM pass is the recording: it reads every page and decides, so it is slow
 * and that is fine — it runs once. The replay pass is the product: it sends the
 * recorded commands straight to the browser with no model in the loop, and that
 * is the one held to the promise.
 */

/** The promise: one prior authorization, replayed, in under two minutes. */
export const BUDGET_MS = 120_000;

/** How often a run is polled. Frequent enough that the timing is honest. */
export const POLL_MS = 1000;

/** When to stop waiting on a replay: past the budget, so an overrun is measured rather than cut off. */
export const REPLAY_TIMEOUT_MS = 300_000;

/** When to stop waiting on a recording pass, which is allowed to take its time. */
export const RECORD_TIMEOUT_MS = Number(process.env.RECORD_TIMEOUT_MS) || 900_000;
