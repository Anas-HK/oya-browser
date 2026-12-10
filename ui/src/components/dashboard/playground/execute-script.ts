/** Interpret validated SDK instructions against one browser, with bounded plain-text output. */
import { compileScript, type Operand, type Step } from './script';
import { scriptBrowser, type ScriptTab, type ProtocolVersion } from './sdk-example';
import { OUTPUT_CHARS } from './constants';

/** Only data values enter the variable table. */
type Value = string | ProtocolVersion | ScriptTab | ScriptTab[] | undefined;
/** State owned by one submission. */
interface Execution {
  /** Allowlisted SDK adapter. */
  browser: Awaited<ReturnType<typeof scriptBrowser>>;
  /** Confirm cancellation before starting the next operation. */
  signal: AbortSignal;
  /** Values never resolve through JavaScript globals. */
  vars: Map<string, Value>;
  /** Append a bounded line to Output. */
  log: (line: string) => void;
}

/** Stop appending once the pane's character limit has been reached. */
function transcript(publish: (output: string) => void) {
  let output = '';

  return (line: string) => {
    if (output.length > OUTPUT_CHARS) return;
    const next = output + line.slice(0, OUTPUT_CHARS) + '\n';
    output = next.length > OUTPUT_CHARS ? next.slice(0, OUTPUT_CHARS) + '\n[Output truncated]' : next;
    publish(output);
  };
}

/** Read only explicit fields from a plain tab record. */
function resolve(arg: Operand, vars: Execution['vars']): Value {
  if ('literal' in arg) return arg.literal;
  const value = vars.get(arg.binding);
  if (!arg.field) return value;
  if (value === undefined) throw Error('Cannot read a field from an undefined value.');
  return Object.getOwnPropertyDescriptor(value, arg.field)?.value;
}

/** SDK methods accept strings for tab ids and destinations. */
function stringArg(value: Value) {
  if (typeof value !== 'string') throw Error('Expected a string argument.');
  return value;
}

/** Keep bounded output readable for strings, records and arrays. */
function format(value: Value): string {
  if (typeof value === 'string') return value.slice(0, OUTPUT_CHARS + 1);
  if (!Array.isArray(value)) return JSON.stringify(value) ?? 'undefined';
  let items = '[';
  for (const item of value) {
    items += (items.length > 1 ? ', ' : '') + JSON.stringify(item);
    if (items.length > OUTPUT_CHARS) break;
  }
  return items + ']';
}

/** Stop formatting further arguments once this console line fills the output budget. */
function printLine(args: Value[]) {
  let line = '';
  for (const [index, value] of args.entries()) {
    line += (index ? ' ' : '') + format(value);
    if (line.length > OUTPUT_CHARS) break;
  }
  return line;
}

/** Explicit handlers ensure no script can use the SDK object for arbitrary dispatch. */
const operations = {
  value: (_state: Execution, args: Value[]) => args[0],
  open: (s: Execution, args: Value[]) => s.browser.open(stringArg(args[0])),
  wait: (s: Execution, args: Value[]) => s.browser.wait(stringArg(args[0])),
  protocol: (s: Execution) => s.browser.protocol(),
  replay: (s: Execution, args: Value[]) => s.browser.replay(stringArg(args[0])),
  tabs: (s: Execution) => s.browser.tabs(),
  log: (s: Execution, args: Value[]) => {
    s.log(printLine(args));
    return undefined;
  },
};

/** Re-throw a deadline or point the SDK error back to the submitted statement. */
function runtimeError(step: Step, signal: AbortSignal, error: unknown): never {
  signal.throwIfAborted();
  throw Error(step.location + ' · ' + (error instanceof Error ? error.message : 'SDK request failed.'));
}

/** Check cancellation before starting each operation. */
async function execute(step: Step, state: Execution) {
  state.signal.throwIfAborted();
  try {
    const args = step.args.map((arg) => resolve(arg, state.vars));
    const value = await operations[step.op](state, args);
    if (step.binding) state.vars.set(step.binding, value);
  } catch (error) {
    runtimeError(step, state.signal, error);
  }
}

/** Only host code receives the selected target and its project credential. */
export interface Submission {
  /** Edited source at the moment Run was pressed. */
  source: string;
  /** Current project credential, never part of script data. */
  key: string;
  /** Selected project browser. */
  id: string;
}

/** Run the validated snapshot using the selected browser until completion or cancellation. */
export async function executeScript(input: Submission, signal: AbortSignal, publish: (output: string) => void) {
  const { source, key, id } = input;
  const steps = compileScript(source);
  const browser = await scriptBrowser(key, id, signal);
  const state: Execution = { browser, signal, vars: new Map(), log: transcript(publish) };
  for (const step of steps) await execute(step, state);
  signal.throwIfAborted();
}
