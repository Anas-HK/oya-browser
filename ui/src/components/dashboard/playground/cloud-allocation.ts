/** Keep just the information needed to retire a Playground allocation after an interrupted request. */
import { Oya, OyaError } from '@oya-ai/browser';
import { apiOrigin } from '@/lib/api';
import { Status } from '@/lib/http-status';

/** A project-owned browser or the nonce that the server used to allocate it. */
interface Receipt {
  /** Known before waiting for readiness. */ id: string;
  /** Persisted before admission. */ nonce: string;
}

/** Definitive refusals cannot have created a sandbox. */
const REFUSED = new Set<number>([
  Status.TOO_MANY_REQUESTS,
  Status.CONFLICT,
  Status.BAD_REQUEST,
  Status.FORBIDDEN,
  Status.UNAUTHORIZED,
]);
/** A cleared receipt permits a fresh nonce on the next Play. */
const EMPTY: Receipt = { id: '', nonce: '' };

/** Restore existing project-keyed records without persisting authorization. */
function read(slot: string, fallback: Receipt): Receipt {
  try {
    const data = JSON.parse(sessionStorage.getItem(slot) || 'null');
    return data?.nonce && typeof data.nonce === 'string' && typeof data.id === 'string' ? data : EMPTY;
  } catch {
    return fallback;
  }
}

/** A missing or terminal control record confirms there is no live session to run against. */
async function terminal(sdk: Oya, id: string) {
  try {
    const row = await sdk.control.session(id);
    return row.id === id && row.provider === 'oya-cloud' && ['failed', 'stopped'].includes(row.state);
  } catch (error) {
    if (error instanceof OyaError && error.status === Status.NOT_FOUND) return true;
    throw error;
  }
}

/** The SDK owns launch and teardown; a receipt survives timeouts and page reload. */
export class CloudAllocation {
  /** In-memory fallback when session storage is blocked. */ private record = EMPTY;
  /** Scope the receipt to this dashboard project. */
  constructor(private slot: string) {}

  /** Inspect whether a visit needs recovery without claiming a stale receipt. */
  hasReceipt() {
    return !!(this.record.nonce || read(this.slot, EMPTY).nonce);
  }

  /** Read after acquiring the project slot, since another mount may have finished cleanup. */
  restore() {
    if (!this.record.nonce) this.record = read(this.slot, this.record);
    return !!this.record.nonce;
  }

  /** Preserve the same record in memory if persistence is unavailable. */
  private save(record: Receipt) {
    const previous = this.record;
    this.record = record;
    try {
      if (read(this.slot, previous).nonce !== previous.nonce) return;
      if (record.nonce) sessionStorage.setItem(this.slot, JSON.stringify(record));
      else sessionStorage.removeItem(this.slot);
    } catch {
      /* This owner still releases its allocation. */
    }
  }

  /** Capture only verified cloud allocations, even when the SDK later fails to attach. */
  private async accepted(response: Response) {
    if (REFUSED.has(response.status)) return this.save(EMPTY);
    if (!response.ok) return;
    const reply = await response.clone().json();
    if (reply.provider === 'oya-cloud' && !reply.reused && typeof reply.id === 'string')
      this.save({ ...this.record, id: reply.id });
  }

  /** Observe start acceptance without altering SDK authentication, timeouts or readiness checks. */
  private transport(signal: AbortSignal): typeof fetch {
    return async (url, init) => {
      const launch = new URL(String(url), apiOrigin()).pathname === '/api/browsers/start';
      const merged = init?.signal ? AbortSignal.any([init.signal, signal]) : signal;
      const response = await fetch(url, launch ? init : { ...init, signal: merged });
      if (launch) await this.accepted(response);
      signal.throwIfAborted();
      return response;
    };
  }

  /** Every normal Play submits a new nonce after prior cleanup is confirmed. */
  async start(key: string, signal: AbortSignal) {
    const nonce = this.record.nonce || crypto.randomUUID();
    this.save({ nonce, id: '' });
    const sdk = new Oya({ apiKey: key, baseUrl: apiOrigin(), fetch: this.transport(signal) });
    const browser = await sdk.browser.start({ provider: 'oya-cloud', name: 'SDK Playground', idempotencyKey: nonce });
    if (browser.provider !== 'oya-cloud' || browser.reused) throw Error('Unable to verify a fresh cloud browser.');
    this.save({ nonce, id: browser.id });
    return browser.id;
  }

  /** Resolve a lost start response by its original project nonce without replaying the launch. */
  private async findId(sdk: Oya) {
    if (this.record.id) return this.record.id;
    const rows = await sdk.control.sessions();
    const match = rows.find(
      (row) => row.provider === 'oya-cloud' && 'idempotencyKey' in row && row.idempotencyKey === this.record.nonce,
    );
    if (match) this.save({ ...this.record, id: match.id });
    return match?.id;
  }

  /** An explicit Play may resume the original admission only when it never acquired a browser. */
  async unresolved(key: string) {
    if (!this.restore() || this.record.id) return false;
    return !(await this.findId(new Oya({ apiKey: key, baseUrl: apiOrigin() })));
  }

  /** Stop only the recorded browser and keep the receipt if cleanup cannot be confirmed. */
  async close(key: string) {
    if (!this.record.nonce) return false;
    const sdk = new Oya({ apiKey: key, baseUrl: apiOrigin() });
    const id = await this.findId(sdk);
    if (!id) throw Error('Waiting for the control plane to confirm the launch.');
    await this.stop(sdk, id);
    this.save(EMPTY);
    return true;
  }

  /** Some successful stop responses need confirmation from the durable control plane. */
  private async stop(sdk: Oya, id: string) {
    const result = await sdk.control.stop(id).catch(async (error: unknown) => {
      if (error instanceof OyaError && error.status === Status.NOT_FOUND && (await terminal(sdk, id))) return null;
      throw error;
    });
    if (result && !(result.ok && result.sandboxRemoved) && !(await terminal(sdk, id)))
      throw Error(result.error || 'Cloud browser cleanup is still pending.');
  }
}
