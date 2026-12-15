/** Named self-hosted servers are separate from mandatory anonymous installation totals. */
'use client';

import { useMemo, useState } from 'react';
import { useAuth } from '@/components/auth-provider';
import { reportingFor } from '@/lib/api';
import type { RegisteredServer } from '@/lib/reporting';
import { Support } from './support';
import { useServers, useRegistration, type Registration, type Client } from './use-servers';
import { BUTTON, CARD, INPUT, NAME_LENGTH } from './constants';

/** Do not retain a previous account's operator emails or one-time credential. */
export function Reporting({ staff = false }: { /** Staff cannot issue credentials here. */ staff?: boolean }) {
  const { token, user } = useAuth();
  const api = useMemo(() => (token ? reportingFor(token) : null), [token]);
  return user && api && <Panel key={user.id} api={api} staff={staff} />;
}

/** Refreshing the list never retrieves a credential. */
function Panel({
  staff,
  api,
}: {
  /** Read-only staff feed. */ staff: boolean;
  /** Scoped request client. */ api: Client;
}) {
  const { rows, refresh } = useServers(api, staff);
  const form = useRegistration(api, refresh);
  return (
    <>
      <section className={CARD}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-text">{staff ? 'Registered servers' : 'Self-hosted servers'}</h2>
          <button type="button" className="min-h-11 text-accent" disabled={rows === undefined} onClick={refresh}>
            Refresh servers
          </button>
        </div>
        <p>
          {staff
            ? 'Latest 100 registrations. These servers can also appear in anonymous totals. Verification confirms use of a reporting credential.'
            : 'Register a server to associate your account and server name with its daily version and connected browser count. The required license report continues separately.'}
        </p>
        {!staff && <Register form={form} />}
        <p role="status">
          {rows === undefined
            ? 'Loading servers…'
            : rows === null
              ? 'Couldn’t load servers. Try refreshing.'
              : !rows.length
                ? 'No registered servers.'
                : ''}
        </p>
        {rows?.map((row) => (
          <Server key={row.id} row={row} form={staff ? undefined : form} />
        ))}
      </section>
      {staff && <Support api={api} />}
    </>
  );
}

/** Never infer identity from the anonymous license ping. */
function Server({
  row,
  form,
}: {
  /** Public fields only. */ row: RegisteredServer;
  /** Operator controls. */ form?: Registration;
}) {
  const status = row.revoked_at ? 'Revoked' : row.last_seen ? 'Verified' : 'Awaiting first authenticated report';
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
      <div className="min-w-0 space-y-1 break-words">
        <h3 className="font-medium text-text">{row.name}</h3>
        <p>{status}</p>
        {row.operator && <p>Operator · {row.operator}</p>}
        {row.last_seen && (
          <p className="text-xs">
            Last report · {new Date(row.last_seen).toLocaleString()} · v{row.version} · {row.browsers} connected
          </p>
        )}
        <p className="break-all font-mono text-xs">{row.id}</p>
      </div>
      {form && !row.revoked_at && (
        <button type="button" className={BUTTON} disabled={form.busy} onClick={() => form.revoke(row)}>
          Revoke
        </button>
      )}
    </div>
  );
}

/** One active credential at a time avoids losing the previous response. */
function Register({ form }: { /** Account mutation state. */ form: Registration }) {
  return (
    <>
      {form.issued ? (
        <Credential value={form.issued.credential} hide={form.hide} />
      ) : (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void form.run(form.issue);
          }}
        >
          <label className="min-w-0 grow">
            Server name
            <input
              className={INPUT}
              required
              maxLength={NAME_LENGTH}
              disabled={form.busy}
              value={form.name}
              onChange={(e) => form.setName(e.target.value)}
            />
          </label>
          <button className={BUTTON} disabled={form.busy || !form.name.trim()}>
            Register server
          </button>
        </form>
      )}
      {form.error && <p role="alert">{form.error}</p>}
    </>
  );
}

/** The secret is excluded from session recording and can be selected if clipboard access fails. */
function Credential({
  value,
  hide,
}: {
  /** One-time secret. */ value: string;
  /** Clear from memory. */ hide: () => void;
}) {
  const [status, setStatus] = useState('');
  /** Keep manual selection available when clipboard access fails. */
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus('Copied.');
    } catch {
      setStatus('Select the credential and copy it manually.');
    }
  }
  return (
    <div className="ph-no-capture space-y-3">
      <p role="status">
        Copy this credential now. Set it as the <code>OYA_REPORTING_KEY</code> secret on your server and restart. You
        won’t see it again.
      </p>
      <input
        className={INPUT}
        aria-label="Reporting credential"
        readOnly
        value={value}
        onFocus={(e) => e.target.select()}
      />
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={BUTTON} onClick={copy}>
          Copy credential
        </button>
        <button type="button" className={BUTTON} onClick={hide}>
          Done
        </button>
        <span role="status">{status}</span>
      </div>
    </div>
  );
}
