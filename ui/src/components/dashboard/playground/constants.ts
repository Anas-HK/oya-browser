/** Playground's acceptance and status endpoints return before the browser finishes the task. */
export const RUN_REQUEST_TIMEOUT_MS = 15_000;
/** Bounded waits let a newly opened tab finish its first navigation. */
export const TITLE_ATTEMPTS = 12;
/** Delay between title reads, in milliseconds. */
export const TITLE_INTERVAL_MS = 500;
/** Overall deadline for an interactive SDK example, including opening the tab. */
export const SDK_TIMEOUT_MS = 35_000;
/** Bound parsing work before building the SDK operation list. */
export const SCRIPT_CHARS = 16_384;
/** Cap each submission's calls and log statements. */
export const SCRIPT_STEPS = 64;
/** Keep the results pane responsive for large tab lists. */
export const OUTPUT_CHARS = 16_384;

/** The editable starting point runs against the browser selected by the user. */
export const STARTER = `const url = "https://oyabrowser.com/docs";
const id = await browser.openTab(url);
const tab = await waitForTab(id);

console.log(tab.title);`;

/** Two readable panes fit once the workbench itself has this many CSS pixels. */
export const SDK_SPLIT_WIDTH = 720;

/** First retry gives the control plane time to observe the stop. */
const FIRST_CLEANUP_RETRY_MS = 500;
/** Final retry allows a slow teardown to finish. */
const LAST_CLEANUP_RETRY_MS = 1500;
/** Bound the time spent automatically checking an unconfirmed cleanup. */
export const CLEANUP_BACKOFF_MS = [FIRST_CLEANUP_RETRY_MS, LAST_CLEANUP_RETRY_MS] as const;
