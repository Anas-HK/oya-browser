/**
 * play(): runs a playbook's generated Playwright module on a page, here in the
 * caller's process. The server only stores and renders the code; nothing replays
 * on its side. Given the caller's own Playwright page the steps run on it, which is
 * the only way to act on a tab the caller's connection opened (each CDP connection
 * has private tabs). With no page, Browser.play() still asks the server to replay.
 */
import { Status } from './constants.js';
import { OyaError } from './errors.js';
import type { PlaybookDefinition, PlayResult, RunData } from './types/index.js';

/** Said when the page is not the one `expectedUrlHash` names. */
export const WRONG_TAB = 'The active tab is not the one expected, so nothing was replayed.';
/** Said when a workflow's assertions need a package that is not installed. */
export const NO_EXPECT = 'play() needs @playwright/test to run this workflow: npm install @playwright/test';
/** Said when the server predates Playwright code in its playbook answers. */
export const NO_CODE =
  'This Oya server returned no Playwright code for the playbook; it is older than this SDK. Upgrade it.';
/** Said when the caller passes a guard a Playwright page cannot check. */
export const NO_TAB_ID =
  'play() runs on a Playwright page, which has no tab id to check: pass expectedUrlHash instead.';

/** A workflow from the desktop recorder: its module takes hooks where a recording's takes the client. */
const WORKFLOW_SCHEMA = 2;
/** Shorter values are left in an error: blanking every "1" would wreck the message and hide nothing. */
const REDACT_MIN_LENGTH = 3;
/** Base 16, for writing a digest as hex. */
const HEX_RADIX = 16;
/** A byte is two hex digits. */
const HEX_BYTE_DIGITS = 2;

/** The part of a Playwright page play() itself reads; the generated module uses the rest. */
export interface PlayPage {
  /** Where the page is now. */
  url(): string;
}

/** A generated module's entry point. */
type Run = (page: PlayPage, vars: RunData, third: unknown, from: number) => Promise<void>;

/** An error a generated module tagged with the step it broke at. */
interface StepError {
  /** The step's number in a recording, or its id in a workflow. */
  oyaStep?: number | string;
  /** What Playwright said. */
  message?: string;
}

/**
 * The module's `run`. This executes code the server sent, with this process's rights:
 * only a `baseUrl` you trust belongs in the client. The specifier is a variable so a
 * bundler leaves the import for the runtime.
 */
async function loaded(playbook: PlaybookDefinition): Promise<Run> {
  if (typeof playbook.playwright !== 'string') throw new OyaError(NO_CODE, Status.SERVER_ERROR, playbook);
  const specifier = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(playbook.playwright);
  return ((await import(specifier)) as { /** The module's entry point. */ default: Run }).default;
}

/** Lowercase SHA-256 hex of text, as `expectedUrlHash` is written. */
async function sha256(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(HEX_RADIX).padStart(HEX_BYTE_DIGITS, '0')).join('');
}

/** Stops before the first step when the page is not the one the caller recorded the hash of. */
async function guard(page: PlayPage, expectedUrlHash?: string): Promise<void> {
  if (expectedUrlHash === undefined) return;
  if ((await sha256(page.url())) !== expectedUrlHash) throw new OyaError(WRONG_TAB, Status.CONFLICT, null);
}

/** A guard that cannot be checked is refused, never skipped: the caller asked not to act on the wrong tab. */
export function refuseTabId(expectedTabId?: string | number): void {
  if (expectedTabId !== undefined) throw new TypeError(NO_TAB_ID);
}

/** `expect` for a workflow's assertions; a data: module cannot import a package itself. */
async function expectOf(): Promise<unknown> {
  const name = '@playwright/test';
  try {
    return ((await import(name)) as { /** Playwright's assertion entry point. */ expect: unknown }).expect;
  } catch (cause) {
    throw new Error(NO_EXPECT, { cause });
  }
}

/** A module's third argument: the client for a recording, hooks that tag the failing step for a workflow. */
async function thirdArgument(playbook: PlaybookDefinition, oya: unknown): Promise<unknown> {
  if (playbook.schemaVersion !== WORKFLOW_SCHEMA) return oya;
  const failedStep = (id: string, error: StepError) => void (error.oyaStep = id);
  return { expect: await expectOf(), failedStep };
}

/** `text` with the run's values blanked: Playwright's error quotes the URL or text it used, which may be a secret. */
function withoutValues(text: string, data: RunData): string {
  const values = Object.values(data)
    .filter((v) => typeof v === 'string' || typeof v === 'number')
    .map(String)
    .filter((v) => v.length >= REDACT_MIN_LENGTH)
    .sort((a, b) => b.length - a.length);
  return values.reduce((out, v) => out.split(v).join('[redacted]'), text);
}

/** A broken step: its number or id, what Playwright said with the run's values blanked, and the error itself. */
export class BrokenStep extends OyaError {
  /** Records the step and keeps Playwright's error as the cause. */
  constructor(
    readonly step: number | string,
    readonly detail: string,
    total: number,
    cause: unknown,
  ) {
    const where = typeof step === 'number' ? `step ${step} of ${total}` : `step ${step}`;
    super(`Replay broke at ${where}: ${detail}`, Status.UNPROCESSABLE, { step });
    Object.assign(this, { cause });
  }
}

/** The step that broke, named; the error itself when it was raised before any step. */
function broken(error: unknown, total: number, data: RunData): unknown {
  const step = (error as StepError | null)?.oyaStep;
  if (!step) return error;
  const firstLine = withoutValues(String((error as StepError).message ?? error).split('\n')[0], data);
  return new BrokenStep(step, firstLine, total, error);
}

/** The hash `expectedUrlHash` compares against, for the page as it is now. */
export const urlHash = (page: PlayPage) => sha256(page.url());

/** What a replay needs besides the page and the playbook. */
export interface PlayContext {
  /** The client a recording's model-written fields call. */
  oya: unknown;
  /** Replay only on the page whose URL has this hash. */
  expectedUrlHash?: string;
}

/** Every step from `from`, with a broken one named. */
async function steps(page: PlayPage, playbook: PlaybookDefinition, data: RunData, run: Attempt): Promise<number> {
  const total = playbook.steps.length;
  const module = await loaded(playbook);
  await module(page, data, await thirdArgument(playbook, run.oya), run.from).catch((error: unknown) => {
    throw broken(error, total, data);
  });
  return total;
}

/** One attempt at the steps. */
interface Attempt extends PlayContext {
  /** The step to start at: 1, or the broken step when retrying after a sign-in. */
  from: number;
}

/**
 * The tab check, then the steps on `page`; the answer has the shape the server's replay gave.
 * The check runs on the first attempt only: after a sign-in the page is rightly somewhere else.
 */
export async function onPage(
  page: PlayPage,
  playbook: PlaybookDefinition,
  data: RunData,
  run: Attempt,
): Promise<PlayResult> {
  if (run.from === 1) await guard(page, run.expectedUrlHash);
  const total = await steps(page, playbook, data, run);
  return { steps: total, total, fellBack: false, healed: false };
}

/** What the server says about a broken step: retry it (a login signed back in), leave the error, or the healed result. */
export type Recovery = PlayResult & { /** Present when the server did not heal. */ retry?: boolean };

/**
 * Runs the steps; a broken one goes to the server through `ask`, and its answer decides what
 * happens next. `retry: true` means a stored login signed the session back in, so the step runs
 * again, once. `retry: false` leaves the error standing. Anything else is the healed result.
 */
export async function recovered(
  attempt: (from: number) => Promise<PlayResult>,
  ask: (broke: BrokenStep, retried: boolean) => Promise<Recovery>,
): Promise<PlayResult> {
  const first = await attempt(1).catch((error: unknown) => error);
  if (!(first instanceof BrokenStep) || typeof first.step !== 'number') return settled(first);
  const answer = await ask(first, false);
  if (answer.retry !== true) return answer.retry === false ? settled(first) : answer;
  return retried(first.step, attempt, ask);
}

/** The one retry after a sign-in: a step that breaks again is healed or left, never retried twice. */
async function retried(
  from: number,
  attempt: (from: number) => Promise<PlayResult>,
  ask: (broke: BrokenStep, retried: boolean) => Promise<Recovery>,
): Promise<PlayResult> {
  const second = await attempt(from).catch((error: unknown) => error);
  if (!(second instanceof BrokenStep)) return settled(second);
  const last = await ask(second, true);
  return last.retry === undefined ? last : settled(second);
}

/** A result returned, an error thrown. */
function settled(outcome: unknown): PlayResult {
  if (outcome instanceof Error) throw outcome;
  return outcome as PlayResult;
}
