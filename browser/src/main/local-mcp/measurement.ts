/** Extract fixed metadata only from authenticated requests. Never retain a JSON-RPC body in the reporter. */
import type { LocalActivity } from './activity.ts';
import { activityTool, type McpActivity } from './usage.ts';

/** Narrow the protocol to the only fields used for timing. */
interface Request {
  /** Only valid protocol requests qualify. */ jsonrpc?: unknown;
  /** A notification has no request ID. */ id?: unknown;
  /** Initialization or tool invocation. */ method?: unknown;
  /** Only the registered tool name may be used. */ params?: { /** Name before validation. */ name?: unknown };
}

/** The result shape exposes no reply text or data. */
interface Reply {
  /** Only the protocol error flag matters. */ result?: { /** Tool failure. */ isError?: boolean };
}

/** Reduce the protocol response to a single category, including refusals before dispatch. */
export function measure(activity: LocalActivity | undefined, session: string, message: unknown) {
  const req = message as Request;
  if (!activity || req?.jsonrpc !== '2.0' || (typeof req.id !== 'number' && typeof req.id !== 'string')) return;
  if (req.method !== 'initialize' && req.method !== 'tools/call') return;
  const tool = req.method === 'tools/call' ? activityTool(req.params?.name) : undefined;
  const finish = activity.begin(session, tool);
  return (reply: Reply | null, outcome?: McpActivity['outcome']) => {
    finish(tool === 'unknown' ? 'refused' : (outcome ?? status(reply)));
  };
}

/** No result is a thrown failure. Successful diagnostics can still return a tool error. */
const status = (reply: Reply | null) => (!reply?.result || reply.result.isError ? 'error' : 'ok');
