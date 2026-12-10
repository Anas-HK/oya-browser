/** Compile the editor's supported JavaScript statements into explicit SDK operations before making any request. */
import { javascriptLanguage } from '@codemirror/lang-javascript';
import { SCRIPT_CHARS, SCRIPT_STEPS } from './constants';

/** The existing JavaScript parser supplies syntax and exact source positions. */
type Node = ReturnType<typeof javascriptLanguage.parser.parse>['topNode'];
/** Plain properties exposed by tab metadata and the protocol version response. */
const fields = ['id', 'url', 'title', 'product', 'protocolVersion'] as const;
/** Accept only data fields returned by this runner. */
const dataField = (field: string): field is (typeof fields)[number] => fields.some((name) => name === field);

/** A log or argument can only reference plain data created by this script. */
export type Operand =
  | { /** String value. */ literal: string }
  | { /** Earlier const. */ binding: string; /** Optional plain tab property. */ field?: (typeof fields)[number] };
/** Only these operations can run on the selected browser. */
type Operation = 'value' | 'open' | 'tabs' | 'protocol' | 'replay' | 'wait' | 'log';
/** Fully validated instruction, with its location retained for runtime failures. */
export interface Step {
  /** The one operation this statement performs. */
  op: Operation;
  /** Evaluated from plain data immediately before the operation. */
  args: Operand[];
  /** Optional const receiving the operation's result. */
  binding?: string;
  /** Location of this instruction in the submitted source. */
  location: string;
}

/** Parsing state is specific to one source snapshot. */
interface Source {
  /** Source slice for a parsed token. */
  text: (node: Node) => string;
  /** One-based location in the editor. */
  locate: (node: Node) => string;
  /** Previously declared constant names. */
  names: Set<string>;
}

/** Skip comments without losing their contribution to error positions. */
function children(node: Node) {
  const result: Node[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling)
    if (child.name !== 'LineComment' && child.name !== 'BlockComment') result.push(child);
  return result;
}

/** Reject unsupported syntax with a position the user can find in the editor. */
function fail(src: Source, node: Node, message: string): never {
  throw Error(src.locate(node) + ' · ' + message);
}

/** Identify grammar recovery nodes before accepting any instructions. */
function checkSyntax(root: Node, src: Source) {
  const cursor = root.cursor();
  do {
    if (cursor.type.isError) fail(src, cursor.node, 'Check the JavaScript syntax here.');
  } while (cursor.next());
}

/** A reference resolves only against constants already declared in this script. */
function reference(node: Node, src: Source) {
  const binding = src.text(node);
  if (node.name !== 'VariableName' || !src.names.has(binding)) fail(src, node, 'Unknown variable: ' + binding);
  return binding;
}

/** Decode quoted string literals without evaluating source or accepting expressions. */
function stringValue(node: Node, src: Source): string {
  const raw = src.text(node);
  try {
    if (raw.startsWith('"')) return JSON.parse(raw);
    const body = raw.slice(1, -1).replace(/\\.|"/gs, (part) => (part === "\\'" ? "'" : part === '"' ? '\\"' : part));
    return JSON.parse('"' + body + '"');
  } catch {
    return fail(src, node, 'Use a quoted string with standard JSON escapes.');
  }
}

/** Allow direct access only to the tab fields documented beside the editor. */
function operand(node: Node, src: Source): Operand {
  if (node.name === 'String') return { literal: stringValue(node, src) };
  if (node.name === 'VariableName') return { binding: reference(node, src) };
  const [base, dot, member] = children(node);
  const field = member && src.text(member);
  if (node.name === 'MemberExpression' && dot?.name === '.' && dataField(field))
    return { binding: reference(base, src), field };
  return fail(src, node, 'Use a string, a constant, or a supported tab or protocol field.');
}

/** Calls name a fixed method rather than looking up a property on the SDK client. */
function operation(name: string, node: Node, src: Source): Operation {
  if (name === 'browser.openTab') return 'open';
  if (name === 'browser.tabs') return 'tabs';
  if (name === 'waitForTab') return 'wait';
  if (name === 'cdp.version') return 'protocol';
  if (name === 'playbook.navigate') return 'replay';
  if (name === 'console.log') return 'log';
  return fail(src, node, 'Unsupported call: ' + name);
}

/** Read a simple dotted call name from tokens so whitespace between them is allowed. */
function calleeName(node: Node, src: Source) {
  const parts = children(node);
  return node.name === 'MemberExpression' ? parts.map(src.text).join('') : src.text(node);
}

/** Arguments are syntax nodes between separators. */
const argumentsOf = (list: Node) => children(list).filter((node) => !['(', ')', ','].includes(node.name));

/** Check awaited calls and their arity before a previous statement can affect a browser. */
function call(node: Node, src: Source, awaited: boolean) {
  const [callee, list] = children(node);
  if (node.name !== 'CallExpression' || list?.name !== 'ArgList') return fail(src, node, 'Expected a supported call.');
  const op = operation(calleeName(callee, src), node, src);
  const args = argumentsOf(list).map((arg) => operand(arg, src));
  if (awaited === (op === 'log')) fail(src, node, 'Use await for SDK calls and call console.log directly.');
  if (op !== 'log' && args.length !== (['tabs', 'protocol'].includes(op) ? 0 : 1))
    fail(src, node, 'Wrong number of arguments.');
  return { op, args };
}

/** Compile one expression without granting access to JavaScript globals. */
function expression(node: Node, src: Source): Pick<Step, 'op' | 'args'> {
  if (node.name === 'AwaitExpression') return call(children(node)[1], src, true);
  if (node.name === 'CallExpression') return call(node, src, false);
  return { op: 'value', args: [operand(node, src)] };
}

/** The named SDK facilities cannot be shadowed by a draft. */
const reserved = new Set(['browser', 'console', 'waitForTab', 'cdp', 'playbook']);

/** Export only literal identifier tokens and keep SDK bindings reserved. */
function checkedName(name: Node, src: Source) {
  const binding = src.text(name);
  if (!/^[$_\p{ID_Start}][$_\p{ID_Continue}]*$/u.test(binding)) fail(src, name, 'Use a plain variable name.');
  if (src.names.has(binding) || reserved.has(binding)) fail(src, name, 'Name already in use.');
  return binding;
}

/** Only a single const can be declared per statement, and SDK bindings stay reserved. */
function declaration(node: Node, src: Source) {
  const [kind, name, equals, value, extra] = children(node).filter((part) => part.name !== ';');
  if (kind.name !== 'const' || name?.name !== 'VariableDefinition' || equals?.name !== 'Equals' || !value || extra)
    return fail(src, node, 'Use const name = expression.');
  const binding = checkedName(name, src);
  const step = expression(value, src);
  src.names.add(binding);
  return { ...step, binding };
}

/** Attach the source position to each instruction for errors during execution. */
function statement(node: Node, src: Source): Step {
  const location = src.locate(node);
  if (node.name === 'VariableDeclaration') return { ...declaration(node, src), location };
  if (node.name === 'ExpressionStatement') return { ...expression(children(node)[0], src), location };
  return fail(src, node, 'Use const, supported browser calls and console.log in this playground.');
}

/** One-based source coordinates match CodeMirror's visible line numbers. */
function position(source: string, node: Node) {
  const prefix = source.slice(0, node.from);
  return 'Line ' + prefix.split('\n').length + ', column ' + (node.from - prefix.lastIndexOf('\n'));
}

/** Compile the entire program before attaching to the selected browser. */
export function compileScript(source: string) {
  if (source.length > SCRIPT_CHARS) throw Error('The script exceeds the editor size limit.');
  const src: Source = { names: new Set(), text: (n) => source.slice(n.from, n.to), locate: (n) => position(source, n) };
  const root = javascriptLanguage.parser.parse(source).topNode;
  checkSyntax(root, src);
  const nodes = children(root);
  if (nodes.length > SCRIPT_STEPS) throw Error('The script exceeds the statement limit.');
  return nodes.map((node) => statement(node, src));
}
