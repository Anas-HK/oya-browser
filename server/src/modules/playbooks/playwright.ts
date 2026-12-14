/**
 * The Playwright code of a playbook: the module the SDK's play() runs and a person can
 * read or run themselves. One table of steps and locators feeds every language, so the
 * JavaScript and Python modules cannot drift apart. Nothing here evaluates the code.
 * Locators follow matchElement's precedence.
 */
import * as workflow from '../../../../browser/src/workflow/index.ts';

const { handlesOf, withoutLiveCount, rawTargetOf, volatileTarget } = workflow as any;

import { pipesOf } from '../agent/chat.ts';
import { HttpError } from '../../platform/errors.ts';
import { Status } from '../../platform/http-status.ts';
import { DEFAULT_SCROLL_PX, LEAVE_WAIT_MS, SCOPED_LOOKUP_MS, WORKFLOW_SCHEMA } from './constants.ts';
import { HAS_PLACEHOLDER, variablesOf } from './variables.ts';
import { javascript } from './playwright-js.ts';
import { python } from './playwright-python.ts';

/** A placeholder in recorded text. */
export interface Placeholder {
  /** The variable it reads. */
  key: string;
  /** The filters it applies, in order; null when it has none. */
  pipes: string[][] | null;
}

/** A piece of recorded text: literal words, or a placeholder. */
export type Part = string | Placeholder;

/** How the recording answered a dialog it accepted. */
export interface DialogAnswer {
  /** What it typed into a prompt, when it typed anything. */
  text?: string;
}

/** What a language needs to know to write the whole module around its steps. */
export interface Module {
  /** The playbook's name, for the header. */
  name: string;
  /** Every variable the steps read. */
  vars: string[];
  /** Notes for the header, without the comment marker. */
  notes: string[];
  /** Whether a placeholder uses a filter, so the helpers must be written out. */
  filters: boolean;
  /** Whether a step asks the model for its text, so `run` takes the `oya` client. */
  asksModel: boolean;
  /** Recorded values the caller may leave out; never a secret. */
  defaults: Record<string, unknown>;
  /** Set when the recording accepted a dialog. */
  dialog: DialogAnswer | null;
  /** Whether a step opens, switches or closes a tab, so the tab finder is needed. */
  tabs: boolean;
  /** Each step's lines, in order. */
  steps: string[][];
}

/**
 * One language's spelling of every locator and action. The table below decides what a
 * step does; a dialect only decides how that reads, which is what keeps the languages equal.
 */
export interface Dialect {
  text(parts: Part[]): string;
  byTestId(id: string): string;
  css(selector: string): string;
  byLabel(parts: Part[], exact: boolean): string;
  byText(parts: Part[], exact: boolean): string;
  /** A control by its recorded name, which is its words or, for an icon with none, its title. */
  byName(parts: Part[]): string;
  byPlaceholder(text: string): string;
  goto(url: string): string[];
  click(locator: string): string[];
  fill(locator: string, value: string): string[];
  select(locator: string, option: string): string[];
  upload(file: string): string[];
  press(key: string): string[];
  waitFor(selector: string, timeout?: number): string[];
  scrollTo(edge: 'top' | 'bottom'): string[];
  wheel(pixels: number): string[];
  /** Scrolls whatever is under a point, for an inner panel. */
  wheelAt(x: number, y: number, dx: number, dy: number): string[];
  hover(locator: string): string[];
  history(move: 'back' | 'forward' | 'reload'): string[];
  dblclick(locator: string): string[];
  dblclickAt(x: number, y: number): string[];
  clickAt(x: number, y: number): string[];
  keyboardType(text: string): string[];
  openTab(url: string): string[];
  switchTab(path: string): string[];
  closeTab(): string[];
  comment(text: string): string[];
  refuse(message: string): string[];
  answer(key: string, question: string): string;
  /** Waits a short while for an element, so an optional step that is not there is skipped soon. */
  appear(locator: string, ms: number): string[];
  optional(lines: string[]): string[];
  /** The step's lines, then a wait for the page they load, so the next step does not act on the old one. */
  leaving(lines: string[], ms: number): string[];
  module(module: Module): string;
}

/** The languages a playbook's code can be asked for in. */
const DIALECTS: Record<string, Dialect> = { javascript, python };

/** A recorded key combination as Playwright names it: the tool accepts `Ctrl`, Playwright only `Control`. */
const chord = (key) => String(key).replace(/\bCtrl\b/g, 'Control');

/** What the native editor operations are on a keyboard. */
const EDIT_KEYS = { select_all: 'ControlOrMeta+a', undo: 'ControlOrMeta+z', redo: 'ControlOrMeta+Shift+z' };

/** An editor operation as its key press; one the table does not know stops the run. */
function editLine(d: Dialect, step) {
  if (Object.hasOwn(EDIT_KEYS, step.operation)) return d.press(EDIT_KEYS[step.operation]);
  return d.refuse(`No Playwright code for the edit ${s(step.operation)}. Re-record this step.`);
}

/** Renders one step as its lines of Playwright. */
type LinesFor = (d: Dialect, step: any) => string[];
/** Renders a recorded element as a Playwright locator. */
type LocatorFor = (d: Dialect, el: any, step: any) => string | null;

/** Form fields, which Playwright finds by their label. */
const FIELD_TAGS = new Set(['input', 'select', 'textarea']);

/** JSON as a literal inside a CSS selector, which reads the same in every language. */
const s = JSON.stringify;

/** Recorded text as its literal words and its placeholders, in order. */
function partsOf(text: string): Part[] {
  return String(text)
    .split(/(\{\{\w+(?:\|[^}]*)?\}\})/)
    .filter(Boolean)
    .map((part) => {
      const m = part.match(/^\{\{(\w+)((?:\|[^}]*)?)\}\}$/);
      return m ? { key: m[1], pipes: m[2] ? pipesOf(m[2]) : null } : part;
    });
}

/**
 * A field by the name its form submits it under. For typing, this goes before the recorded words: an input
 * with no label of its own is recorded with the words around it (a grid's whole filter row), which Playwright's
 * label lookup never finds. Only for typing, since radio buttons and checkboxes share one name.
 */
const fieldByName = (d: Dialect, el) => d.css(`${el.tag || ''}[name=${s(el.name)}]`);

/**
 * How each handle reads as a Playwright locator. Which handle to reach for first
 * is not decided here, `HANDLES` decides, so this code and a recording's replay
 * aim at the same element. One difference in how: typing into a named field goes by
 * that name here (fieldByName), where the replay matches the recorded words.
 */
const AS_LOCATOR: Record<string, LocatorFor> = {
  testId: (d, el) => d.byTestId(el.testId),
  // Only where the target will be written the same way again: a link carrying the
  // visit's own qid matches nothing on the next run, so a lower handle takes it.
  href: (d, el) => (volatileTarget(rawTargetOf(el)) ? null : d.css(`a[href=${s(rawTargetOf(el))}]`)),
  domId: (d, el) => d.css(`[id=${s(el.domId)}]`),
  ariaLabel: (d, el) => d.byLabel([withoutLiveCount(el.ariaLabel)], true),
  // Already a Playwright selector: the analyzer writes it as one, anchored on the
  // container where this name occurs once ('[data-row="7"] button:text-is("View")').
  scoped: (d, el) => d.css(el.scoped),
  // A form field is found by its label, as a person reads it; anything else by its words.
  text: (d, el, step) => {
    if (step.action === 'type' && el.name) return fieldByName(d, el);
    return step.action === 'type' || FIELD_TAGS.has(el.tag)
      ? d.byLabel(partsOf(el.text), false)
      : d.byName(partsOf(el.text));
  },
  name: (d, el) => fieldByName(d, el),
  placeholder: (d, el) => d.byPlaceholder(el.placeholder),
  path: (d, el) => d.css(el.path),
};

/**
 * The first recorded handle that renders as a locator at all, in the shared order of
 * trust. A handle whose renderer declines, a link target that will read differently
 * next visit, is passed over, exactly as it is when the recording is matched live.
 */
function locatorFor(d: Dialect, el, step) {
  return (
    handlesOf(el)
      .map((h) => AS_LOCATOR[h.kind]?.(d, el, step))
      .find(Boolean) || null
  );
}

/**
 * A click aimed by its data: a label that is only the value is matched whole; one
 * that carries it among the recorded option's other words ("{{cpt}} - CT head") by
 * the value alone, since those other words change with the option.
 */
function dataDriven(d: Dialect, text: string) {
  if (/^\{\{[^}]+\}\}$/.test(text)) return d.byText(partsOf(text), true);
  return d.byText(partsOf(text.match(/\{\{[^}]+\}\}/)![0]), false);
}

/** The recorded element as a Playwright locator, by the shared order of trust. */
function locator(d: Dialect, step) {
  const el = step.el || {};
  if (step.action === 'click' && HAS_PLACEHOLDER.test(el.text || '')) return dataDriven(d, el.text);
  // Unaimable steps never reach here, linesOf refuses them, so the floor is only
  // for an action that needs no element.
  return locatorFor(d, el, step) || d.css(el.tag || 'body');
}

/** Actions that cannot run without knowing which element they act on. */
const NEEDS_ELEMENT = new Set(['click', 'double_click', 'type', 'select_option']);

/** Whether this step can be aimed at anything on a later page. */
function aimable(d: Dialect, step) {
  const el = step.el || {};
  if (step.unaimable) return false;
  // A data-driven click aims by the value it is given, not by a recorded handle.
  if (step.action === 'click' && HAS_PLACEHOLDER.test(el.text || '')) return true;
  return Boolean(locatorFor(d, el, step));
}

/**
 * A step nothing can aim. It used to render as a click on `page.locator("body")`,
 * which runs, does nothing, and lets the rest of the script carry on as though the
 * step had worked. Code that cannot reach its element says so and stops.
 */
function refusal(d: Dialect, step) {
  const what = step.el?.tag ? `a <${step.el.tag}>` : 'an element';
  return d.refuse(`Cannot replay this ${step.action}: no stable handle was recorded for ${what}. Re-record this step.`);
}

/** A scroll step: to the top, to the bottom, or by an amount. */
function scrollLines(d: Dialect, step) {
  if (step.direction === 'top' || step.direction === 'bottom') return d.scrollTo(step.direction);
  return d.wheel((step.direction === 'up' ? -1 : 1) * (Number(step.amount) || DEFAULT_SCROLL_PX));
}

/** A free-text field's words: the caller's, or the model's answer to the field's question. */
const typed = (d: Dialect, step) =>
  step.answer ? d.answer(step.answer.key, step.answer.question) : d.text(partsOf(step.text ?? ''));

/** Steps that leave only a comment: there is nothing to run, so nothing to guard or skip. */
const INERT = new Set(['handle_dialog']);

/** Action → its lines of Playwright. */
const LINES: Record<string, LinesFor> = {
  navigate: (d, step) => d.goto(d.text(partsOf(String(step.url ?? '')))),
  click: (d, step) => d.click(locator(d, step)),
  type: (d, step) => d.fill(locator(d, step), typed(d, step)),
  select_option: (d, step) => d.select(locator(d, step), d.text(partsOf(step.option ?? ''))),
  // Not locator(step): the recorded handle is the visible button or drop zone, and
  // setInputFiles needs the input itself, which is found from that anchor.
  upload_file: (d, step) => d.upload(d.text(partsOf(step.file ?? ''))),
  press_key: (d, step) => d.press(String(step.key)),
  key_chord: (d, step) => d.press(chord(step.key)),
  edit_text: (d, step) => editLine(d, step),
  scroll_at: (d, step) => d.wheelAt(Number(step.x), Number(step.y), Number(step.delta_x), Number(step.delta_y)),
  // The handler the module installs already answered it; without this the recorded
  // step would read as unknown and the code would carry a stray comment.
  handle_dialog: (d) => d.comment('dialog answered by the handler above'),
  wait: (d, step) => d.waitFor(String(step.selector), step.timeout ? Number(step.timeout) : undefined),
  scroll: scrollLines,
  hover: (d, step) => d.hover(locator(d, step)),
  go_back: (d) => d.history('back'),
  go_forward: (d) => d.history('forward'),
  reload: (d) => d.history('reload'),
  double_click: (d, step) => (step.el ? d.dblclick(locator(d, step)) : d.dblclickAt(Number(step.x), Number(step.y))),
  // A point, not a handle. Kept so the run is complete; the dialect flags it as the
  // line that breaks when a layout moves.
  click_coordinates: (d, step) => d.clickAt(Number(step.x), Number(step.y)),
  keyboard_type: (d, step) => d.keyboardType(d.text(partsOf(step.text ?? ''))),
  open_tab: (d, step) => d.openTab(d.text(partsOf(step.url ?? step.tabUrl ?? ''))),
  // The tab is found by where it went, since a tab index is not stable across runs
  // and an SSO url carries a fresh token every time.
  switch_tab: (d, step) => d.switchTab(pathOf(step.tabUrl)),
  close_tab: (d) => d.closeTab(),
};

/** Whether any step asks the model for its text, so `run` needs the `oya` client. */
const asksModel = (steps) => steps.some((step) => step.answer);

/** The origin and path of a url, which is what identifies a tab across runs. */
function pathOf(url) {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return String(url ?? '');
  }
}

/**
 * One step as Playwright. An action with no line here stops the run at that step: a skipped
 * step would let play() report a task done that it did not do. A step the
 * recording marked optional (a popup that may not show) must not stop the run when it misses.
 */
function linesOf(d: Dialect, step) {
  const lines = requiredLines(d, step);
  if (!step.optional || INERT.has(step.action)) return lines;
  // Without this an optional popup that never shows holds the run for Playwright's whole timeout.
  const locator = NEEDS_ELEMENT.has(step.action) && locatorFor(d, step.el || {}, step);
  return d.optional([...(locator ? d.appear(locator, SCOPED_LOOKUP_MS) : []), ...lines]);
}

/** The step's lines, or the line that stops the run when it has none or nothing to aim at. */
function requiredLines(d: Dialect, step) {
  const known = typeof step.action === 'string' && Object.hasOwn(LINES, step.action);
  // Worded apart from "Cannot replay": reports count that prefix as steps with no stable handle.
  if (!known) return d.refuse(`No Playwright code for the step ${s(step.action)}. Re-record this step.`);
  if (NEEDS_ELEMENT.has(step.action) && !aimable(d, step)) return refusal(d, step);
  const lines = LINES[step.action](d, step);
  return step.leaves && !step.opensTab ? d.leaving(lines, LEAVE_WAIT_MS) : lines;
}

/** The only languages there is code for, so a typo is a 400 and not a silent default. */
function dialectFor(language: string) {
  if (Object.hasOwn(DIALECTS, language)) return DIALECTS[language];
  throw new HttpError(Status.BAD_REQUEST, 'language must be "javascript" or "python"', {
    code: 'invalid_request',
    field: 'language',
  });
}

/**
 * A version-2 workflow's code comes from the generator the desktop shares, which writes
 * JavaScript only. Saying so beats handing Python a module it cannot run.
 */
function workflowCode(pb, language: string) {
  if (language === 'javascript') return workflow.generate(pb).code;
  throw new HttpError(
    Status.UNPROCESSABLE,
    `Playbook ${pb.name} is a version-2 workflow, which has no Python Playwright code yet. Run it from the TypeScript SDK.`,
    { code: 'unsupported_language' },
  );
}

/** What the module's header and helpers are written from. */
const headOf = (pb, vars: string[]) => ({
  name: pb.name,
  vars,
  notes: uploadNote(pb.steps),
  filters: /\{\{\w+\|/.test(JSON.stringify(pb.steps)),
  asksModel: asksModel(pb.steps),
});

/** What `run` sets up before its first step. */
const setupOf = (pb, vars: string[]) => ({
  defaults: exportDefaults(pb, vars),
  dialog: dialogOf(pb.steps),
  tabs: pb.steps.some((step) => TAB_STEPS.has(step.action)),
});

/**
 * The step, noted when the next one moves to another tab: its page went nowhere, the new tab did, so
 * waiting for this page to load another would hold the run for the whole wait.
 */
const beforeTab = (step, next) => (step.leaves && TAB_STEPS.has(next?.action) ? { ...step, opensTab: true } : step);

/** A playbook as a Playwright module in that language, with non-secret defaults the caller can override. */
export function renderPlaywright(pb, language = 'javascript') {
  const dialect = dialectFor(language);
  if (pb.schemaVersion === WORKFLOW_SCHEMA) return workflowCode(pb, language);
  const vars = variablesOf(pb.steps);
  const steps = pb.steps.map((step, i) => linesOf(dialect, beforeTab(step, pb.steps[i + 1])));
  return dialect.module({ ...headOf(pb, vars), ...setupOf(pb, vars), steps });
}

/**
 * In this module they are paths, because that is what setInputFiles takes; the caller
 * passes a path for the variable where the recording held a file() value.
 */
function uploadNote(steps) {
  const uploads = steps
    .filter((step) => step.action === 'upload_file')
    .map((step) => variablesOf([step])[0])
    .filter(Boolean);
  if (!uploads.length) return [];
  const what = uploads.length > 1 ? 'are file paths' : 'is a file path';
  return [`here ${uploads.join(', ')} ${what}, not an Oya file() value`];
}

/** Actions whose line needs the browser context and the tab finder. */
const TAB_STEPS = new Set(['open_tab', 'switch_tab', 'close_tab']);

/** Recorded defaults the steps use, minus secrets. */
function exportDefaults(pb, vars) {
  // Compared as text, as transfer.ts does: a secret named 123 must still be left out.
  const secrets = new Set((pb.secrets || []).map(String));
  return Object.fromEntries(
    Object.entries(pb.defaults || {}).filter(([key]) => vars.includes(key) && !secrets.has(key)),
  );
}

/**
 * Playwright blocks the page on a dialog nobody answers. The recording shows
 * which way this flow went, so the code answers the same way.
 */
function dialogOf(steps) {
  const dialogs = steps.filter((step) => step.action === 'handle_dialog' && step.accept !== false);
  if (!dialogs.length) return null;
  const answered = dialogs.find((step) => step.prompt_text);
  return answered ? { text: String(answered.prompt_text) } : {};
}
