/** Retain a project owner across sidebar navigation and credential renewal. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { CloudSession, cloudSlot, EMPTY_CLOUD } from './cloud-session';

/** A server-rendered or unselected project has no session. */
const empty = () => EMPTY_CLOUD;
/** No subscription until the project identity has been resolved. */
const noop = () => () => {};

/** Resolve the storage slot without allowing a stale response to attach to a different project. */
function resolveOwner(project: string | null | undefined, key: string, set: (owner: CloudSession) => void) {
  const controller = new AbortController();
  void cloudSlot(project, key).then((slot) => {
    if (!controller.signal.aborted) set(new CloudSession(slot, key));
  });
  return () => controller.abort();
}

/** Delay storage access until the user first visits the playground. */
function useOwner(project: string | null | undefined, key: string, visible: boolean) {
  const [owner, setOwner] = useState<CloudSession | null>(null);
  useEffect(() => {
    if (key && visible && !owner) return resolveOwner(project, key, setOwner);
  }, [project, key, visible, owner]);
  return owner;
}

/** Leaving cancels code but leaves the project's cleanup request alive. */
function visit(owner: CloudSession | null, visible: boolean) {
  if (!visible || !owner) return;
  void owner.recover();
  return owner.cancel;
}

/** Restore on opening the playground. A project switch remounts the caller. */
export function useCloudSession(project: string | null | undefined, key: string, visible: boolean) {
  const owner = useOwner(project, key, visible);
  useEffect(() => owner?.authorize(key), [owner, key]);
  useEffect(() => visit(owner, visible), [owner, visible]);
  const state = useSyncExternalStore(owner?.subscribe ?? noop, () => owner?.state ?? EMPTY_CLOUD, empty);
  return { owner, state };
}
