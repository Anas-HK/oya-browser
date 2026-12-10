/** Reveals the project owner's key on request and ignores responses after the field leaves its scope. */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Status } from '@/lib/http-status';
import { message, projectRequest } from './project-api';
import type { Failure, KeyAnswer } from './types';

/** The field holds a revealed key only while the same account and project are displayed. */
interface KeyState {
  /** Fetched project key, or empty before reveal. */
  key: string;
  /** Whether the most recent copy succeeded. */
  copied: boolean;
  /** An actionable request failure. */
  error: string;
  /** Whether a request is in progress. */
  busy: boolean;
}

/** Initial, concealed state. */
const EMPTY: KeyState = { key: '', copied: false, error: '', busy: false };

/** Explains access refusals without guessing who owns a missing project. */
function reason(e: unknown) {
  const status = (e as Failure).status;
  if (status === Status.FORBIDDEN) return 'Only the project owner can see its API key.';
  if (status === Status.NOT_FOUND) return 'The key is unavailable. Check the selected project and your access.';
  return message(e, 'Could not load the API key.');
}

/** A refused clipboard permission leaves a selectable field for manual copy. */
async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Reads the key using the account token and checks its lifetime before either side effect. */
async function reveal(token: string, projectId: string, signal: AbortSignal, set: (s: KeyState) => void) {
  try {
    const { key } = await projectRequest<KeyAnswer>(token, projectId, 'POST', {}, '/key');
    if (signal.aborted) return;
    const copied = await copy(key);
    if (!signal.aborted) set({ ...EMPTY, key, copied });
  } catch (e) {
    if (!signal.aborted) set({ ...EMPTY, error: reason(e) });
  }
}

/** A repeated click supersedes the previous reveal before it can copy a stale response. */
function beginRequest(request: RefObject<AbortController | null>) {
  request.current?.abort();
  request.current = new AbortController();
  return request.current.signal;
}

/** The keyed parent remounts the field when its project or account changes. */
export function useProjectKey(token: string, projectId: string) {
  const [state, setState] = useState<KeyState>(EMPTY);
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => request.current?.abort(), []);
  const show = () => {
    setState({ ...EMPTY, busy: true });
    return reveal(token, projectId, beginRequest(request), setState);
  };
  return { ...state, show };
}
