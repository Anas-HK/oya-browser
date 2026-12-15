/** In-memory local MCP timings. Only the clock map sees session IDs, never the batch sender. */
import { ACTIVITY_BATCH, MAX_DURATION_MS, type McpActivity } from './usage.ts';
import { ACTIVITY_CAPACITY, ACTIVITY_INTERVAL_MS, MCP_MAX_SESSIONS } from './constants.ts';

/** Durable retries are intentionally absent. A failed send drops its batch. */
type Sender = (events: McpActivity[]) => Promise<void>;

/** A suspended machine or a clock anomaly cannot create invalid numeric properties. */
const elapsed = (start: number) => Math.min(MAX_DURATION_MS, Math.max(0, Math.round(performance.now() - start)));

/** Own one bounded buffer and one in-flight batch per desktop process. */
export class LocalActivity {
  /** Do not store commands, raw replies or client credentials. */
  private readonly pending: McpActivity[] = [];
  /** Session IDs are private map keys. Eviction drops a duration, never invents a close. */
  private readonly starts = new Map<string, number>();
  /** Only one flush is scheduled between bursts. */
  private timer?: NodeJS.Timeout;
  /** Invalidate old completions when changing accounts. */
  private epoch = 0;
  /** A slow send applies backpressure without holding up an MCP request. */
  private sending = false;
  /** The owner verifies disclosure and current attribution before sending. */
  private readonly send: Sender;

  /** Keep network behavior outside the clock and buffer. */
  constructor(send: Sender) {
    this.send = send;
  }

  /** Begin an initialization or tool call without keeping the request. */
  begin(session: string, tool?: string) {
    const [epoch, start] = [this.epoch, performance.now()];
    return (outcome: McpActivity['outcome']) => {
      if (epoch !== this.epoch) return;
      const duration_ms = elapsed(start);
      if (tool) return this.push({ kind: 'tool', tool, duration_ms, outcome });
      if (outcome === 'ok') this.remember(session, start);
      this.push({ kind: 'initialize', duration_ms, outcome });
    };
  }

  /** Bound memory for clients which never send DELETE. */
  private remember(session: string, start: number) {
    if (this.starts.size >= MCP_MAX_SESSIONS) this.starts.delete(this.starts.keys().next().value!);
    this.starts.set(session, start);
  }

  /** A repeated or unknown DELETE cannot add a duration. */
  end(session: string) {
    const start = this.starts.get(session);
    if (start === undefined) return;
    this.starts.delete(session);
    this.push({ kind: 'close', duration_ms: elapsed(start), outcome: 'ok' });
  }

  /** Drop queued work on shutdown, suppression and identity changes. */
  clear() {
    this.epoch++;
    this.starts.clear();
    this.pending.length = 0;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Never await a timer or a network send in the MCP handler. */
  private push(event: McpActivity) {
    if (this.pending.length >= ACTIVITY_CAPACITY) return;
    this.pending.push(event);
    this.schedule();
  }

  /** Limit request frequency even if the port is flooded. */
  private schedule() {
    if (this.timer || this.sending || !this.pending.length) return;
    this.timer = setTimeout(() => void this.flush(), ACTIVITY_INTERVAL_MS);
    this.timer.unref?.();
  }

  /** A failed batch is dropped and the next batch is independent. */
  private async flush() {
    this.timer = undefined;
    this.sending = true;
    try {
      await this.send(this.pending.splice(0, ACTIVITY_BATCH));
    } catch {
      // Only the attempted batch is lost. Newer calls still have their own delivery attempt.
    }
    this.sending = false;
    this.schedule();
  }
}
