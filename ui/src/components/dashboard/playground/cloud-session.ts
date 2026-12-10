/** One Play owns a fresh cloud browser from allocation through confirmed cleanup. */
import { CloudAllocation } from './cloud-allocation';
import { CLEANUP_BACKOFF_MS, SDK_TIMEOUT_MS } from './constants';
import { executeScript } from './execute-script';
import { compileScript } from './script';

/** Phases shared by the execution toolbar, preview and Output. */
type Phase = 'idle' | 'starting' | 'running' | 'stopping' | 'finished' | 'cleanupFailed';

/** Cleanup diagnostics stay independent of printed output and script errors. */
export interface CloudState {
  /** Phase of the current Play. */ phase: Phase;
  /** Only set while the script owns a ready browser. */ id: string;
  /** Example captured when the program started. */ example: string;
  /** Captured console output. */ output: string;
  /** Validation, startup or execution failure. */ error: string;
  /** An unconfirmed stop that can be retried. */ cleanupError: string;
  /** The last allocated browser was confirmed closed. */ closed: boolean;
}

/** Displayed before the first user gesture. */
export const EMPTY_CLOUD: CloudState = {
  phase: 'idle',
  id: '',
  output: '',
  example: '',
  error: '',
  cleanupError: '',
  closed: false,
};

/** Different mounts of the same project must not recover a browser while it is still being launched. */
const slots = new Map<string, Promise<void>>();

/** Release the project slot after background cleanup, even when its original view has unmounted. */
async function inSlot(slot: string, work: () => Promise<void>) {
  const next = (slots.get(slot) ?? Promise.resolve()).then(work, work);
  slots.set(slot, next);
  try {
    await next;
  } finally {
    if (slots.get(slot) === next) slots.delete(slot);
  }
}

/** Separate project credentials without persisting any secrets. */
export async function cloudSlot(project: string | null | undefined, key: string) {
  if (project) return 'oya:playground:project:' + project;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return 'oya:playground:key:' + Array.from(new Uint8Array(digest)).join('.');
}

/** Normalize SDK and transport failures for the workspace. */
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** One project owner survives sidebar switches and closes browsers after the UI disappears. */
export class CloudSession {
  /** Cached snapshot for React. */ state = EMPTY_CLOUD;
  /** One listener per mounted workspace. */ private listeners = new Set<() => void>();
  /** The active launch, submission, or cleanup lease. */ private request: AbortController | null = null;
  /** Only this receipt can be stopped by the current operation. */ private allocation: CloudAllocation;

  /** Bind storage and authorization to the originating project. */
  constructor(
    private slot: string,
    private key: string,
  ) {
    this.allocation = new CloudAllocation(slot);
  }

  /** Renew the current project's credentials. */
  authorize(key: string) {
    this.key = key;
  }

  /** Stop executing the snapshot when its initiating view closes; cleanup retains ownership. */
  cancel = () => this.request?.abort();

  /** Subscribe without creating a cloud browser. */
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Publish a stable snapshot independently from the latest editor contents. */
  private update(changes: Partial<CloudState>) {
    this.state = { ...this.state, ...changes };
    this.listeners.forEach((listener) => listener());
  }

  /** Claim the local slot before the first await so rapid Plays cannot double-submit. */
  private async own(work: (signal: AbortSignal) => Promise<void>) {
    if (this.request || !this.key) return;
    const request = new AbortController();
    this.request = request;
    try {
      await inSlot(this.slot, () => work(request.signal));
    } finally {
      this.request = null;
    }
  }

  /** Retry temporary cleanup failures without replaying any script or allocation. */
  private async close(attempt = 0): Promise<boolean> {
    try {
      const closed = await this.allocation.close(this.key);
      this.update({ closed, cleanupError: '' });
      return true;
    } catch (error) {
      return this.retryClose(attempt, message(error));
    }
  }

  /** Bound retries and preserve the receipt and output for an explicit later Play. */
  private async retryClose(attempt: number, reason: string) {
    const delay = CLEANUP_BACKOFF_MS[attempt];
    if (delay === undefined) return this.unconfirmed(reason);
    this.update({ cleanupError: 'Could not confirm browser cleanup. Retrying…' });
    await new Promise((resolve) => setTimeout(resolve, delay));
    return this.close(attempt + 1);
  }

  /** Keep the snapshot and receipt until another cleanup can be confirmed. */
  private unconfirmed(reason: string) {
    const cleanupError = 'Could not confirm browser cleanup. Play will retry cleanup first. ' + reason;
    this.update({ phase: 'cleanupFailed', cleanupError });
    return false;
  }

  /** A restored record is cleanup-only, including old manually started sessions. */
  private async retire() {
    if (!this.allocation.restore()) return true;
    this.update({ id: '', phase: 'stopping' });
    return this.close();
  }

  /** A revisit retries interrupted cleanup without submitting code. */
  recover = () => {
    if (this.request || !this.allocation.hasReceipt()) return;
    return this.own(async () => {
      if (await this.retire()) this.update({ phase: 'finished' });
    });
  };

  /** The program deadline starts when the browser is ready; closing uses independent requests. */
  private async execute(source: string, id: string, cancel: AbortSignal) {
    const signal = AbortSignal.any([cancel, AbortSignal.timeout(SDK_TIMEOUT_MS)]);
    this.update({ phase: 'running', id });
    try {
      await executeScript({ source, id, key: this.key }, signal, (output) => this.update({ output }));
    } catch (error) {
      if (!cancel.aborted) this.update({ error: signal.aborted ? 'The run timed out.' : message(error) });
    }
  }

  /** Validate before allocating, and never submit a stale snapshot after navigation. */
  private async launch(source: string, signal: AbortSignal) {
    compileScript(source);
    const id = await this.allocation.start(this.key, signal);
    signal.throwIfAborted();
    await this.execute(source, id, signal);
  }

  /** Only a new Play can re-submit an unresolved nonce; opening the page never allocates. */
  private async preparePlay() {
    try {
      return (await this.allocation.unresolved(this.key)) || this.retire();
    } catch (error) {
      return this.unconfirmed(message(error));
    }
  }

  /** Always retire a known or uncertain allocation, even when readiness or execution fails. */
  private async cycle(source: string, signal: AbortSignal, example: string) {
    if (!(await this.preparePlay())) return;
    if (signal.aborted) return this.update({ phase: 'finished' });
    this.update({ ...EMPTY_CLOUD, phase: 'starting', example });
    await this.launch(source, signal)
      .catch((error) => {
        if (!signal.aborted) this.update({ error: message(error) });
      })
      .finally(() => this.finish());
  }

  /** Wait for shutdown before reporting a finished run. */
  private async finish() {
    if (await this.retire()) this.update({ id: '', phase: 'finished' });
  }

  /** A normal Play owns exactly one snapshot and one fresh browser. */
  play = (source: string, example = '') => {
    if (!source.trim() || !this.key || this.request) return;
    this.update({ phase: 'starting' });
    return this.own((signal) => this.cycle(source, signal, example));
  };
}
