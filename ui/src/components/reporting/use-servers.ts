/** Server credentials live only in the mounted, authenticated account view. */
import { useState, useEffect, useRef } from 'react';
import type { reportingFor } from '@/lib/api';
import type { RegisteredServer } from '@/lib/reporting';

/** An account-bound SDK client. */
export type Client = ReturnType<typeof reportingFor>;
/** A single server's one-time response. */
interface Issued {
  /** Bound to the row for revocation. */ id: string;
  /** Never included in a list request. */ credential: string;
}
/** Discard late results after a mutation or sign-out. */
function load(read: Client['servers'], save: (rows: RegisteredServer[] | null) => void) {
  let live = true;
  const receive = (rows: RegisteredServer[] | null) => {
    if (live) save(Array.isArray(rows) ? rows : null);
  };
  void read().then(receive, () => receive(null));
  return () => {
    live = false;
  };
}

/** A failed load is distinct from a successful empty result. */
export function useServers(api: Client, staff: boolean) {
  const [rows, setRows] = useState<RegisteredServer[] | null>();
  const [revision, bump] = useState(0);
  useEffect(() => load(staff ? api.registrations : api.servers, setRows), [api, staff, revision]);
  const refresh = () => {
    setRows(undefined);
    bump((n) => n + 1);
  };
  return { rows, refresh };
}

/** An uncertain response can be retried with the same request ID. */
function useIssue(api: Client) {
  const [name, setName] = useState('');
  const [issued, show] = useState<Issued>();
  const request = useRef(new Map<string, string>());
  const clear = () => setName('');
  const issue = () => create(api, name, request.current).then(show).then(clear);
  const forget = (id: string) => forgetRequest(request.current, id);
  return { name, setName, issued, hide: () => show(undefined), issue, forget };
}

/** A revoked lost response no longer owns the next registration attempt. */
function forgetRequest(request: Map<string, string>, id: string) {
  for (const [name, value] of request) if (value === id) request.delete(name);
}

/** Verify a one-time response before clearing the form. */
async function create(api: Client, name: string, request: Map<string, string>) {
  const id = request.get(name) ?? crypto.randomUUID();
  request.set(name, id);
  const { credential } = await api.register(name.trim(), id);
  if (!credential) throw Error('Missing credential');
  request.clear();
  return { id, credential };
}

/** Always reload after uncertain delivery so a lost credential can be revoked. */
function useMutation(refresh: () => void) {
  const [state, set] = useState({ busy: false, error: '' });
  const finish = (error = '') => {
    set({ busy: false, error });
    refresh();
  };
  const run = (change: () => Promise<void>) => save(change, state.busy, set, finish);
  return { ...state, run };
}

/** A lost response must not hide a newly created row from its operator. */
type Progress = (state: {
  /** Disable competing actions. */ busy: boolean;
  /** Explain uncertain writes. */ error: string;
}) => void;
/** Reset the failure message on every confirmed attempt. */
function save(change: () => Promise<void>, busy: boolean, set: Progress, finish: (error?: string) => void) {
  if (busy) return;
  set({ busy: true, error: '' });
  const message = 'Couldn’t confirm the change. Check the list and revoke any server with a lost credential.';
  return change().then(
    () => finish(),
    () => finish(message),
  );
}

/** Revoke only the row the operator confirmed. */
export function useRegistration(api: Client, refresh: () => void) {
  const form = useIssue(api);
  const mutation = useMutation(refresh);
  /** Hide the key even if the response is lost. */
  function revoke(row: RegisteredServer) {
    if (!window.confirm('Revoke reporting for ' + row.name + ' (' + row.id + ') permanently?')) return;
    if (form.issued?.id === row.id) form.hide();
    void mutation.run(() => api.revoke(row.id).then(() => form.forget(row.id)));
  }
  return { ...form, ...mutation, revoke };
}

/** UI controls share one pending mutation. */
export type Registration = ReturnType<typeof useRegistration>;
