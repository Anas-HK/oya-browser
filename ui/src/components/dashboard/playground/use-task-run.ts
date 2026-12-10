/** Follows the accepted project run across tab changes until it ends. */
import { useEffect, useRef, useState } from 'react';
import { ApiError, errorMessage } from '@/lib/api-client';
import { withDeadline } from './request-deadline';
import type { ExampleId } from './catalog';
import { Status } from '@/lib/http-status';
import { getRun, respondToRun, startShowcase } from '../playbooks/api';
import { RUN_POLL_MS } from '../playbooks/constants';
import { isEnded } from '../playbooks/format';
import type { RunInfo } from '../playbooks/types';

/** The poller updates the current run or explains a temporary outage. */
interface Watch {
  /** Accept a fresh status. */ update: (value: RunInfo) => void;
  /** The service has discarded this run. */ missing: (id: string) => void;
  /** Clear or display a polling error. */ trouble: (message: string) => void;
}

/** Report a failed status read only while this observation is current. */
function retryRead(signal: AbortSignal, sink: Watch, id: string, error: unknown) {
  if (signal.aborted) return false;
  if (error instanceof ApiError && error.status === Status.NOT_FOUND) {
    sink.missing(id);
    return false;
  }
  sink.trouble(`Could not refresh this run. Retrying. ${errorMessage(error)}`);
  return true;
}

/** Publish a live snapshot only while its original project is still observed. */
function acceptStatus(signal: AbortSignal, sink: Watch, run: RunInfo) {
  if (signal.aborted) return false;
  sink.update(run);
  sink.trouble('');
  return !isEnded(run.status);
}

/** Return whether another status read is needed. */
function readStatus(key: string, id: string, signal: AbortSignal, sink: Watch) {
  return withDeadline((bounded) => getRun(key, id, bounded), signal).then(
    (run) => acceptStatus(signal, sink, run),
    (err) => retryRead(signal, sink, id, err),
  );
}

/** Cancel both the pending timer and any read that has already started. */
function stopWatch(controller: AbortController, timer: ReturnType<typeof setTimeout>) {
  controller.abort();
  clearTimeout(timer);
}

/** Schedule each read after the preceding request settles. */
function watchRun(key: string, id: string, sink: Watch) {
  const controller = new AbortController();
  const poll = async () => {
    const again = await readStatus(key, id, controller.signal, sink);
    if (again && !controller.signal.aborted) timer = setTimeout(poll, RUN_POLL_MS);
  };
  let timer = setTimeout(poll, RUN_POLL_MS);
  return () => stopWatch(controller, timer);
}

/** Release the timer and pending fetch when its project, key, or run changes. */
function useStatus(key: string, id: string | null, update: Watch['update']) {
  const [error, trouble] = useState('');
  const [missingId, missing] = useState('');
  const lost = !!id && missingId === id;
  useEffect(() => (id && !lost ? watchRun(key, id, { update, trouble, missing }) : undefined), [key, id, update, lost]);
  return { lost, trouble: id && !lost ? error : '' };
}

/** A lost response can follow acceptance, so only a person can decide to submit again. */
function startError(error: unknown) {
  if (error instanceof ApiError && error.status < Status.INTERNAL_SERVER_ERROR) return error.message;
  return `Could not confirm whether the task started. Check the browser before submitting again. ${errorMessage(error)}`;
}

/** Writes are serialized synchronously, including before React commits the disabled button. */
function useSubmissionLock() {
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const change = (value: boolean) => {
    lock.current = value;
    setBusy(value);
  };
  return { busy, lock, change };
}

/** Keep the button locked until the server's response has been handled. */
function submitAction(state: ReturnType<typeof useSubmissionLock>, setError: (message: string) => void) {
  return async (action: () => Promise<void>, message: (e: unknown) => string) => {
    if (state.lock.current) return;
    state.change(true);
    setError('');
    await action()
      .catch((e) => setError(message(e)))
      .finally(() => state.change(false));
  };
}

/** Preserve a server refusal or uncertain outcome after releasing the lock. */
function useSubmit() {
  const state = useSubmissionLock();
  const [error, setError] = useState('');
  return { busy: state.busy, error, send: submitAction(state, setError) };
}

/** Submission and response share the same lock and visible run. */
type Send = ReturnType<typeof useSubmit>['send'];

/** Replace the previous result as soon as a new launch has been accepted locally. */
async function launch(key: string, id: string, example: ExampleId, update: (run: RunInfo | null) => void) {
  update(null);
  update(await withDeadline((signal) => startShowcase(key, id, example, signal)));
}

/** Bind the result to the originating example inside the submission lock. */
function useStart(key: string, active: boolean, update: (run: RunInfo | null) => void, send: Send) {
  const [exampleId, select] = useState<ExampleId | null>(null);
  const start = (id: string, example: ExampleId) =>
    send(async () => {
      if (!id || active) return;
      select(example);
      await launch(key, id, example, update);
    }, startError);
  return { start, exampleId };
}

/** Replace the displayed pause only after the server accepts the reply. */
async function resume(key: string, run: RunInfo | null, reply: string, update: Watch['update'], clear: () => void) {
  if (run?.status !== 'needs_attention' || !run.attention?.id) return;
  const attentionId = run.attention.id;
  await withDeadline((signal) => respondToRun(key, run.id, reply.trim() || 'done', attentionId, signal));
  clear();
  update({ ...run, status: 'running', attention: null });
}

/** An answer draft belongs to exactly one human handoff, even if another client resolves it. */
function useAnswerText(run: RunInfo | null) {
  const id = run?.attention ? JSON.stringify([run.id, run.attention.id]) : '';
  const [draft, write] = useState({ id, text: '' });
  if (id !== draft.id) write({ id, text: '' });
  return { reply: id === draft.id ? draft.text : '', setReply: (text: string) => write({ id, text }) };
}

/** A failed transport leaves reply delivery unknown until the next status read. */
function replyError(error: unknown) {
  return error instanceof ApiError
    ? error.message
    : `Could not confirm your reply. Checking the run status. ${errorMessage(error)}`;
}

/** Resume a paused run and let the next serialized status read confirm the outcome. */
function useReply(key: string, run: RunInfo | null, update: Watch['update'], send: Send) {
  const { reply, setReply } = useAnswerText(run);
  const respond = () => send(() => resume(key, run, reply, update, () => setReply('')), replyError);
  return { reply, setReply, respond };
}

/** Keep a write error visible until the corresponding run moves on. */
function actionError(run: RunInfo | null, error: string, trouble: string) {
  return ((!run || run.status === 'needs_attention') && error) || trouble;
}

/** Project-scoped form state survives ordinary navigation and clears with its keyed parent. */
export function useTaskRun(key: string) {
  const [run, setRun] = useState<RunInfo | null>(null);
  const { busy, error, send } = useSubmit();
  const pending = !!run && !isEnded(run.status);
  const { trouble, lost } = useStatus(key, pending && !busy ? run.id : null, setRun);
  const active = pending && !lost;
  const started = useStart(key, active, setRun, send);
  const reply = useReply(key, run, setRun, send);
  return { run, busy, active, lost, error: actionError(run, error, trouble), ...started, reply };
}
