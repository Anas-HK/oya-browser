/**
 * The table's rows, or a "no match" row when the filter hides them all.
 */
import type { RefObject } from 'react';
import type { BrowserRow } from '../types';
import FleetRow, { type FleetRowProps } from './fleet-row';

/** The rows to paint, plus what each row needs. */
interface Props extends Omit<FleetRowProps, 'r' | 'selected' | 'checked'> {
  /** Rows painted. */
  shown: BrowserRow[];
  /** Id of the row open in the side panel. */
  selectedId: string | null;
  /** Ticked row ids. */
  checked: Set<string>;
  /** The body element, for keeping the selection in view. */
  bodyRef: RefObject<HTMLTableSectionElement | null>;
}

/** One FleetRow per shown browser. */
export default function TableBody({ shown, selectedId, checked, bodyRef, ...row }: Props) {
  return (
    <tbody ref={bodyRef}>
      {shown.map((r) => (
        <FleetRow key={r.id} r={r} selected={r.id === selectedId} checked={checked.has(r.id)} {...row} />
      ))}
    </tbody>
  );
}
