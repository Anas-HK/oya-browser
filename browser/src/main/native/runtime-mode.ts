/**
 * The opt-in native Runtime mode of the external CDP front door (OYA_CDP_NATIVE_RUNTIME=1).
 *
 * By default a page session's Runtime domain passes through to the tab's own debugger, which is
 * what unmodified Playwright, Puppeteer and Stagehand clients rely on; a page can tell that the
 * debugger's Runtime agent is on (it formats a logged Error, running the page's
 * Error.prepareStackTrace). In this mode the browser's native runtime answers Runtime instead and
 * nothing enables that agent. It is opt-in because it is not at parity yet: frames inside iframes,
 * workers, structured console arguments and exception details still need engine support, so
 * clients that use them must stay on the default.
 */

/** Whether this browser was started in the native Runtime mode. The one place the variable is read. */
export function nativeRuntimeMode(): boolean {
  return process.env.OYA_CDP_NATIVE_RUNTIME === '1';
}
