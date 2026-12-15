/** Staff suppression records the explanation and requires confirmation against the full desktop ID. */
import { useState } from 'react';
import type { reportingFor } from '@/lib/api';
import { INPUT, BUTTON, CARD, REASON_LENGTH } from './constants';

/** The ID and reason remain available for correction on failure. */
export function Support({ api }: { /** Session-scoped actions. */ api: ReturnType<typeof reportingFor> }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [id, setId] = useState('');
  const [reason, setReason] = useState('');
  /** Retain failed input and clear it only after a durable stop. */
  function stop() {
    if (busy || !window.confirm('Stop reporting for ' + id.trim() + '?')) return;
    setBusy(true);
    setStatus('');
    return api
      .suppress(id.trim(), reason.trim())
      .then(success, () => setStatus('Couldn’t stop reporting. Try again.'))
      .finally(() => setBusy(false));
  }
  /** Keep the exact reference available to the staff member. */
  function success() {
    setStatus('Reporting stopped for ' + id.trim() + '. This desktop will update on its next report.');
    setId('');
    setReason('');
  }
  return (
    <form
      className={CARD}
      onSubmit={(e) => {
        e.preventDefault();
        void stop();
      }}
    >
      <h2 className="font-semibold text-text">Desktop reporting</h2>
      <p>Use the ID from Help → Usage reporting. This action records your account, the reason and the time.</p>
      <label className="block">
        Installation ID
        <input className={INPUT} required disabled={busy} value={id} onChange={(e) => setId(e.target.value)} />
      </label>
      <Reason reason={reason} busy={busy} setReason={setReason} />
      <button className={BUTTON} disabled={busy || !id.trim() || !reason.trim()}>
        Stop reporting
      </button>
      <p role="status" className="break-all">
        {status}
      </p>
    </form>
  );
}

/** Retain the support note on failure. */
function Reason({
  reason,
  busy,
  setReason,
}: {
  /** Note. */ reason: string;
  /** Pending action. */ busy: boolean;
  /** Edit the note. */ setReason: (s: string) => void;
}) {
  return (
    <label className="block">
      Reason
      <input
        className={INPUT}
        required
        disabled={busy}
        maxLength={REASON_LENGTH}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </label>
  );
}
