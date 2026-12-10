/** Choose the one connected target automatically, or let the user select among several. */
import { useState } from 'react';
import type { BrowserRow } from '../types';

/** Project state that determines whether commands can be sent. */
export interface FleetProps {
  /** Active project credential. */ apiKey: string;
  /** Project-owned fleet. */ browsers: BrowserRow[];
  /** Whether the fleet has loaded. */ loaded: boolean;
  /** An outdated list cannot safely launch a run. */ loadError: string | null;
}

/** A choice cannot silently follow a different device after disconnection. */
export function useTarget(rows: BrowserRow[]) {
  const [chosen, select] = useState('');
  const selected = chosen ? rows.find((b) => b.id === chosen)?.id : rows.length === 1 ? rows[0].id : '';
  return { selected: selected || '', select, rows, chosen };
}

/** Identify the selected browser and support changing or replacing it. */
export function Target({
  target,
  label,
  id,
}: {
  /** Selection state. */ target: ReturnType<typeof useTarget>;
  /** Device kind. */ label: string;
  /** Optional focus destination for controls that request a choice. */ id?: string;
}) {
  if (!target.rows.length) return null;
  if (target.rows.length === 1 && target.selected)
    return (
      <p>
        {label} · <strong>{target.rows[0].name || target.selected}</strong>
      </p>
    );
  return (
    <label>
      {label}
      <select id={id} className="field" value={target.selected} onChange={(e) => target.select(e.target.value)}>
        <option value="">Select a browser</option>
        {target.rows.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name || b.id}
          </option>
        ))}
      </select>
    </label>
  );
}
