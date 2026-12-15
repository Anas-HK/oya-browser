/** A fixed vocabulary keeps tool arguments and attacker-chosen names out of analytics. */
const TOOL_NAMES = new Set([
  'unknown',
  'browser_identity',
  'browser_read_frames',
  'browser_eval',
  'browser_hit_test',
  'browser_native_click',
  'browser_frame_type',
  'analyze_page',
  'navigate',
  'click',
  'type',
  'press_key',
  'scroll',
  'viewport',
  'screenshot',
  'go_back',
  'go_forward',
  'read_console',
  'read_network',
  'wait_for',
  'list_tabs',
  'open_tab',
  'switch_tab',
  'close_tab',
  'handle_dialog',
]);

/** Cap each unauthenticated request and the work it can trigger. */
export const ACTIVITY_BATCH = 24;
/** A long-lived session saturates at the largest positive signed millisecond counter. */
export const MAX_DURATION_MS = 2_147_483_647;
/** Only fixed outcomes may replace the RPC result. */
const OUTCOMES = new Set(['ok', 'error', 'refused', 'timeout']);

/** A single measurement never carries a session handle or message payload. */
export interface McpActivity {
  /** Initialization and observed closure are independent of tool calls. */ kind: 'initialize' | 'tool' | 'close';
  /** Elapsed monotonic time on this device. */ duration_ms: number;
  /** The caller-visible result reduced to a category. */ outcome: 'ok' | 'error' | 'refused' | 'timeout';
  /** Present only for tool measurements. */ tool?: string;
}

/** Shared device context for one batch. */
export interface ActivityBatch {
  /** Random ID also used for staff suppression. */ id: string;
  /** Desktop runtime family, never an OS username or hostname. */ platform: string;
  /** Release number only. */ version: string;
  /** Bounded observations without arguments or results. */ events: McpActivity[];
}

/** Unknown names must collapse before they leave the device. */
export const activityTool = (name: unknown) => (typeof name === 'string' && TOOL_NAMES.has(name) ? name : 'unknown');

/** Check the exact JSON shape on both sides of the wire. */
function exact(value: object, ...keys: string[]) {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

/** Only tools carry a name. A close measures an observed orderly shutdown. */
function validMeasurement(event: McpActivity) {
  if (!event || !OUTCOMES.has(event.outcome)) return false;
  const ms = event.duration_ms;
  if (!Number.isInteger(ms) || ms < 0 || ms > MAX_DURATION_MS) return false;
  if (event.kind === 'tool')
    return exact(event, 'kind', 'duration_ms', 'outcome', 'tool') && activityTool(event.tool) === event.tool;
  if (!exact(event, 'kind', 'duration_ms', 'outcome')) return false;
  return event.kind === 'initialize' || (event.kind === 'close' && event.outcome === 'ok');
}

/** Only random installation identifiers are valid suppression references. */
const INSTALLATION = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

/** Reject the entire batch before sending or counting any item. */
export function validActivity(batch: ActivityBatch) {
  if (!exact(batch, 'id', 'platform', 'version', 'events')) return false;
  if (typeof batch.id !== 'string' || !INSTALLATION.test(batch.id)) return false;
  if (!['darwin', 'win32', 'linux'].includes(batch.platform)) return false;
  if (typeof batch.version !== 'string' || !/^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(batch.version)) return false;
  const events = batch.events;
  if (!Array.isArray(events) || !events.length || events.length > ACTIVITY_BATCH) return false;
  return Array.from(events).every(validMeasurement);
}

/** Fail closed on unknown properties, even if a caller bypasses the SDK types. */
const activitySender = (send: typeof fetch) => async (batch: ActivityBatch, signal: AbortSignal, proof?: string) => {
  if (!validActivity(batch)) throw Error('Invalid activity report');
  return postUsage(send, 'local-mcp-activity', batch, signal, proof);
};

/** Reporting clients can reach only Oya's hosted receiver, without cookies or redirects. */
export function usageReporter(send: typeof fetch = fetch) {
  return {
    desktop: (id: string, signal: AbortSignal, proof?: string) => postUsage(send, 'local-mcp', { id }, signal, proof),
    activity: activitySender(send),
    server: (credential: string, version: string, browsers: number, signal: AbortSignal) =>
      postUsage(send, 'registered-server', { version, browsers }, signal, credential),
  };
}

/** Credentials stay in the authorization header and are scoped to one reporting purpose. */
async function postUsage(send: typeof fetch, path: string, body: object, signal: AbortSignal, bearer?: string) {
  const headers = { 'Content-Type': 'application/json', ...(bearer && { Authorization: 'Bearer ' + bearer }) };
  const init = { method: 'POST', headers, body: JSON.stringify(body), signal };
  const url = 'https://oyabrowser.com/api/telemetry/' + path;
  const response = await send(url, { ...init, redirect: 'error', credentials: 'omit', cache: 'no-store' });
  if (!response.ok) throw Error('Reporting unavailable');
  return response.json() as Promise<{ /** A staff stop or revoked credential. */ stopped: boolean }>;
}
