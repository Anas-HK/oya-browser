/** Measure RPC work without reading arguments, returning errors to analytics or retaining request IDs. */
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { JSONRPCMessage, RequestId } from '@modelcontextprotocol/sdk/types.js';
import { track, type McpMetrics } from '../modules/telemetry/index.ts';
import { RELEASE_VERSION } from '../platform/version.ts';
import { BROWSER_TOOL_NAMES } from './browser-tools.ts';
import { MAX_REFUSED_MEASUREMENTS } from './constants.ts';
import { APP_ONLY_TOOLS } from './browser-card.ts';

/** Names are checked against registered tools, never supplied by the caller verbatim. */
function knownTool(name: unknown) {
  const extra = ['start_browser', 'stop_browser', 'pool_status', 'show_browser', ...APP_ONLY_TOOLS];
  return typeof name === 'string' && (BROWSER_TOOL_NAMES.includes(name) || extra.includes(name)) ? name : 'unknown';
}

/** RPC IDs stay within this request's map and never enter the measurement. */
interface Start {
  /** A monotonic clock avoids jumps during a call. */ time: number;
  /** No tool for an initialize request. */ tool?: string;
}

/** Ignore notifications, responses and non-product protocol traffic. */
function operation(message: JSONRPCMessage, time = performance.now()): Start | undefined {
  if (!message || !('method' in message) || !('id' in message)) return;
  if (message.method === 'initialize') return { time };
  if (message.method === 'tools/call') return { time, tool: knownTool(message.params?.name) };
}

/** Only a fixed result category leaves this function. */
function outcome(message: JSONRPCMessage, start: Start): McpMetrics['outcome'] {
  if (start.tool === 'unknown') return 'refused';
  if ('error' in message) return 'error';
  if ('result' in message && message.result.isError) return 'error';
  return 'ok';
}

/** Only the deployment's configured analytics destination receives this event. */
function record(key: string, start: Start, outcome: McpMetrics['outcome']) {
  const duration_ms = Math.max(0, Math.round(performance.now() - start.time));
  const fields = { duration_ms, outcome, platform: process.platform, version: RELEASE_VERSION || 'unknown' };
  if (start.tool) track.mcpToolCalled(key, { ...fields, tool: start.tool });
  else track.mcpInitialized(key, fields);
}

/** Auth failures are anonymous. Never forward an unverified key for account lookup. */
export function refused(req, time: number) {
  if (req.method !== 'POST') return;
  const messages = Array.isArray(req.body) ? req.body.slice(0, MAX_REFUSED_MEASUREMENTS) : [req.body];
  for (const body of messages) {
    if (!body || typeof body !== 'object' || body.jsonrpc !== '2.0') continue;
    if (typeof body.id !== 'string' && typeof body.id !== 'number') continue;
    const started = operation(body, time);
    if (started) record('', started, 'refused');
  }
}

/** The SDK chains pre-connect observers. Correlate responses once, including streamed and batched calls. */
export class MeasuredTransport extends StreamableHTTPServerTransport {
  /** Only authenticated project keys can resolve an actor. */
  private readonly key: string;
  /** This transport lives for a single HTTP request. */
  private readonly active = new Map<RequestId, Start>();

  /** Attach observers before the SDK installs its own handlers. */
  constructor(key: string) {
    super({ sessionIdGenerator: undefined });
    this.key = key;
    this.onmessage = (message) => {
      const started = operation(message);
      if (started && 'id' in message) this.active.set(message.id, started);
    };
    this.onclose = () => this.clearPending();
  }

  /** Count abandoned operations at most once, even if a late reply arrives. */
  clearPending() {
    for (const start of this.active.values()) record(this.key, start, 'error');
    this.active.clear();
  }

  /** Observe only RPC results, leaving notifications and server-initiated requests untouched. */
  override async send(message: JSONRPCMessage, options?: Parameters<StreamableHTTPServerTransport['send']>[1]) {
    let sent = false;
    try {
      await super.send(message, options);
      sent = true;
    } finally {
      this.complete(message, sent);
    }
  }

  /** A failed write or an earlier disconnect must never become a successful delivery. */
  private complete(message: JSONRPCMessage, sent: boolean) {
    if (!('id' in message) || !('error' in message || 'result' in message)) return;
    const start = this.active.get(message.id);
    this.active.delete(message.id);
    if (start) record(this.key, start, sent ? outcome(message, start) : 'error');
  }
}
