/**
 * Native Runtime mode only: the page's console as Runtime events, from the browser's own console
 * stream (log-stream.ts). The debugger's Runtime agent is what normally emits them, and in this
 * mode it is never on. The stream carries rendered text only, so each message is one string
 * argument (an object arrives as "[object Object]"), with no stack; an uncaught error is told from
 * a logged one by the engine's "Uncaught " prefix, which a page could imitate with console.error.
 */
import type { NativeEventSink } from './log-stream.ts';

/** How the engine starts the text of an uncaught error. */
const UNCAUGHT = 'Uncaught ';
/** The Runtime console type for each Log level. */
const TYPES: Record<string, string> = { error: 'error', warning: 'warning', info: 'log', verbose: 'debug' };

/** A Log entry, as far as it is read here. */
interface Entry {
  /** The Log level. */
  level: string;
  /** The rendered message. */
  text: string;
  /** When it was logged. */
  timestamp: number;
  /** The script's address, when known. */
  url?: string;
  /** Its zero-based line, when known. */
  lineNumber?: number;
}

/** An uncaught error as Runtime.exceptionThrown; the description is all the stream knows of it. */
function thrown(entry: Entry, context: number, id: number): Record<string, unknown> {
  const description = entry.text.slice(UNCAUGHT.length);
  const exception = { type: 'object', subtype: 'error', className: 'Error', description };
  const where = { lineNumber: entry.lineNumber ?? 0, columnNumber: 0, ...(entry.url ? { url: entry.url } : {}) };
  const details = { exceptionId: id, text: 'Uncaught', executionContextId: context, exception, ...where };
  return { timestamp: entry.timestamp, exceptionDetails: details };
}

/** A console message as Runtime.consoleAPICalled with its text as the one argument. */
function called(entry: Entry, context: number): Record<string, unknown> {
  const args = [{ type: 'string', value: entry.text }];
  return { type: TYPES[entry.level] ?? 'log', args, executionContextId: context, timestamp: entry.timestamp };
}

/**
 * A sink for Log entries that emits them as Runtime events in the main context `context` names.
 * Entries logged before a context is known are dropped: a client ignores an event for a context it
 * has not been told about.
 */
export function consoleAsRuntime(emit: NativeEventSink, context: () => number | undefined): NativeEventSink {
  let exceptions = 0;
  return (_method, params) => {
    const [entry, id] = [params.entry as Entry, context()];
    if (id === undefined) return;
    const uncaught = entry.level === 'error' && entry.text.startsWith(UNCAUGHT);
    if (uncaught) emit('Runtime.exceptionThrown', thrown(entry, id, ++exceptions));
    else emit('Runtime.consoleAPICalled', called(entry, id));
  };
}
