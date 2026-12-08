/** Main and isolated-world evaluation and object lifecycles backed by Oya's native per-frame V8 registry. */
import type { NativePage } from './page.ts';
import { watchNativeLog, type NativeEventSink } from './log-stream.ts';
import { consoleAsRuntime } from './runtime-console.ts';
import type { RuntimeContext, RuntimeReply, RuntimeFrame } from './runtime-types.ts';
import { RuntimeContexts } from './runtime-contexts.ts';
import { runtimeParameters, runtimeOperation } from './runtime-commands.ts';
import { RuntimeValues } from './runtime-values.ts';
import { RuntimeEvents } from './runtime-events.ts';
import { nativeRuntimeMode } from './runtime-mode.ts';
import { markNode } from './runtime-nodes.ts';
/** The operations whose result can be a new object handle. */
const HANDLE_OPS = ['evaluate', 'invoke', 'await'];
/** Already-validated external runtime arguments. */
type Params = Record<string, unknown>;
/** Independent native context and value namespace for one external connection. */
export class NativeRuntime {
  /** Value handles and context ids never belong to the global page driver. */
  private readonly contexts: RuntimeContexts;
  /** Handle routing retains exact native documents across child-frame calls. */
  private readonly values = new RuntimeValues();
  /** Share child-frame identities with the connection’s frame-tree service. */
  constructor(frameId?: (frame: RuntimeFrame) => string) {
    this.contexts = new RuntimeContexts(frameId);
  }
  /** Exceptions are correlated without pretending unknown source locations are known. */
  private exception = 0;
  /** Execute only on the exact tab's owned document and world; context selectors are validated. */
  async execute(page: NativePage, target: string, op: string, params: Params): Promise<object> {
    if (op === 'createWorld') return { executionContextId: (await this.contexts.create(page, target, params)).id };
    if (op === 'dropGroup') return this.dropGroup(page, target, params);
    const owner = this.values.owner(target, params);
    const selected = owner?.context || this.contexts.selected(target, params);
    const context = await this.contexts.resolve(page, target, selected);
    if (selected && context.uniqueId !== selected.uniqueId) throw Error('Stale or foreign native execution context');
    this.contexts.validate(context, params);
    return this.run(context, op, params, owner?.group || '');
  }
  /** The native document token guards navigation between selection and execution. */
  private async run(context: RuntimeContext, op: string, params: Params, group: string): Promise<object> {
    if (op === 'context') return {};
    this.values.validate(context, params);
    const nativeOp = runtimeOperation(op, params);
    const reply = await this.contexts.perform(context, nativeOp, runtimeParameters(op, params));
    if (nativeRuntimeMode() && HANDLE_OPS.includes(op)) await this.describe(context, reply);
    this.values.remember(context, String(params.objectGroup ?? group), reply);
    if (op === 'drop') this.values.release(context.target, params);
    return this.response(reply, context);
  }
  /**
   * Native Runtime mode: a returned handle to a DOM node says so, as a CDP client expects
   * (runtime-nodes.ts). The evaluation already ran, so a probe that fails leaves the handle
   * unmarked; it never fails the call or loses the handle.
   */
  private async describe(context: RuntimeContext, reply: RuntimeReply): Promise<void> {
    await markNode(reply, (operation, params) => this.contexts.perform(context, operation, params)).catch(() => {});
  }
  /** A group spans this socket's known documents on one target, never another tab. */
  private async dropGroup(page: NativePage, target: string, params: Params): Promise<object> {
    const tasks = this.contexts.forTarget(target).map(async (context) => {
      this.contexts.requireOwned(page, context.frame);
      await this.contexts.perform(context, 'dropGroup', runtimeParameters('dropGroup', params));
    });
    const results = await Promise.allSettled(tasks);
    this.values.release(target, params);
    const failure = results.find((result) => result.status === 'rejected');
    return groupResult(failure);
  }

  /** Context notifications come from actual native readiness and document identities. */
  watch(page: NativePage, target: string, allowed: () => boolean, emit: NativeEventSink): () => void {
    const stopContexts = new RuntimeEvents({
      page,
      allowed,
      emit,
      current: () => this.contexts.all(page, target),
      subscribe: (changed) => this.contexts.subscribe(changed),
    }).start();
    return this.withConsole(page, allowed, emit, stopContexts);
  }
  /** Native Runtime mode: the page's console comes with the contexts (runtime-console.ts); the stop ends both. */
  private withConsole(page: NativePage, allowed: () => boolean, emit: NativeEventSink, stop: () => void): () => void {
    if (!nativeRuntimeMode()) return stop;
    const main = (): number | undefined => this.contexts.mainId(page);
    const stopLog = watchNativeLog(page, allowed, consoleAsRuntime(emit, main));
    return () => (stop(), stopLog());
  }
  /** Preserve page exceptions separately from native cancellation and unsupported capabilities. */
  private response(reply: RuntimeReply, context: RuntimeContext): object {
    if (reply.exception) return exceptionReply(reply, context.id, ++this.exception);
    if (reply.properties) return { result: reply.properties };
    return reply.result ? { result: reply.result } : {};
  }
  /** Release this socket's native value groups; other agents' handles remain intact. */
  dispose(): void {
    this.contexts.dispose();
    this.values.clear();
  }
}
/** Page exceptions have a separate result channel; source locations remain unknown. */
function exceptionReply(reply: RuntimeReply, context: number, id: number): object {
  const exception = reply.exception!;
  const exceptionDetails = { ...exception, ...exceptionPosition(context, id) };
  return { result: reply.result, exceptionDetails };
}
/** Unknown source positions are not inferred from generated wrapper code. */
function exceptionPosition(context: number, id: number): object {
  return { exceptionId: id, executionContextId: context, lineNumber: 0, columnNumber: 0 };
}

/** Group cleanup waits for all native documents even when one has been replaced. */
function groupResult(failure: PromiseSettledResult<unknown> | undefined): object {
  if (failure?.status === 'rejected') throw failure.reason;
  return {};
}
