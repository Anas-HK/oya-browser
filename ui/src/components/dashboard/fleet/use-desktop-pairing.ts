/** Hand off one project-scoped, single-use pairing code to the installed desktop. */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { withDeadline } from '../playground/request-deadline';
import { desktopSignInUrl } from '../config';
import { useToast } from '../toast';

/** Tell the user how to retry a failed or timed-out pairing request. */
function pairingError(err: unknown) {
  const reason = err instanceof Error ? err.message : 'Could not connect to Oya Desktop.';
  return 'Try connecting again. ' + reason;
}

/** Ignore a response if its originating workspace closed while the request was in flight. */
async function openDesktop(apiKey: string, toast: ReturnType<typeof useToast>, signal: AbortSignal) {
  try {
    const url = await withDeadline((bounded) => desktopSignInUrl(apiKey, 'default', undefined, bounded), signal);
    if (signal.aborted) return;
    window.location.href = url;
    toast('Opening Oya Desktop. Allow your browser to open the app if prompted.', 'info');
  } catch (err) {
    if (!signal.aborted) toast(pairingError(err), 'error');
  }
}

/** Claim the shared pairing slot synchronously so two card clicks mint one code. */
function claim(request: RefObject<AbortController | null>) {
  if (request.current && !request.current.signal.aborted) return null;
  request.current = new AbortController();
  return request.current;
}

/** Only show a pending handoff for the credential that initiated it. */
interface PendingPairing {
  /** Credential in effect when the user clicked. */
  key: string;
  /** Invalidated when the originating workspace closes. */
  signal: AbortSignal;
}

/** The shared request slot and its visible pending state. */
interface PairingSlot {
  /** Synchronous lock for every trigger. */
  request: RefObject<AbortController | null>;
  /** Display the current pending request across triggers. */
  pending: (value: PendingPairing | null) => void;
}

/** Release only the request that finished, even when an older project responds late. */
async function pair({ request, pending }: PairingSlot, key: string, toast: ReturnType<typeof useToast>) {
  const controller = claim(request);
  if (!controller) return;
  pending({ key, signal: controller.signal });
  await openDesktop(key, toast, controller.signal);
  if (request.current !== controller || controller.signal.aborted) return;
  request.current = null;
  pending(null);
}

/** Every trigger shares one in-flight request until its pairing link is ready. */
export function useDesktopPairing(apiKey: string) {
  const toast = useToast();
  const request = useRef<AbortController | null>(null);
  const [pending, setPending] = useState<PendingPairing | null>(null);
  useLayoutEffect(() => () => request.current?.abort(), [apiKey]);
  const connectDesktop = () => apiKey && pair({ request, pending: setPending }, apiKey, toast);
  return { pairing: pending?.key === apiKey && !pending.signal.aborted, connectDesktop };
}
