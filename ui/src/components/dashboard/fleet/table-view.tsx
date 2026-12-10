/**
 * The scrolling table area: the empty state, or the table and its "show more".
 */
import { DataRegion } from '../data-region';
import type { MouseEvent } from 'react';
import type { BrowserRow } from '../types';
import type { FleetTableProps } from '../fleet-table';
import type { FleetTableState } from './use-fleet-table';
import Empty from './empty';
import { NO_FILTER } from './constants';
import ShowMore from './show-more';
import TableHead from './table-head';
import TableBody from './table-body';

/** The table's props, its derived state, and the row menu opener. */
interface Props extends FleetTableProps {
  /** State from `useFleetTable`. */
  view: FleetTableState;
  /** Opens the right-click menu for a row. */
  onMenu: (e: MouseEvent, r: BrowserRow) => void;
}

/** Table, or the empty state when nothing runs. */
export default function FleetTableView({ view, onMenu, rows, ...p }: Props) {
  const { visible, limit, setLimit } = view;
  return (
    <DataRegion label="Browser fleet table">
      {rows.length === 0 ? (
        <Empty apiKey={p.apiKey} />
      ) : !visible.length ? (
        <div className="fleet-empty" role="status">
          <h2>No browsers match your filters</h2>
          <button className="btn-ghost" onClick={() => p.onFilter(NO_FILTER)}>
            Clear filters
          </button>
        </div>
      ) : (
        <table className="data-table fleet-data w-full table-fixed border-collapse text-[13px]" aria-label="Browsers">
          <TableHead
            sort={view.sort}
            onSort={view.toggleSort}
            allChecked={view.allChecked}
            onToggleAll={view.toggleAll}
          />
          <TableBody
            shown={view.shown}
            bodyRef={view.bodyRef}
            selectedId={p.selectedId}
            checked={p.checked}
            onSelect={p.onSelect}
            onToggle={view.toggle}
            onMenu={onMenu}
            onConnect={p.onConnect}
            onStop={p.onStop}
            now={p.now}
          />
        </table>
      )}
      {visible.length > limit && <ShowMore limit={limit} total={visible.length} setLimit={setLimit} />}
    </DataRegion>
  );
}
