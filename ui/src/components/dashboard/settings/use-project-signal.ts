/** A sign-in response may navigate only while its original project credential is in view. */
import { useLayoutEffect, useRef } from 'react';

/** A click captures this signal before starting the project-bound external handoff. */
export function useProjectSignal(key: string) {
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    return () => controller.abort();
  }, [key]);
  return () => request.current!.signal;
}
