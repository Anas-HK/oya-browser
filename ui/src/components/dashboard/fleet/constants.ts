/**
 * Every number and fixed table the fleet strip and fleet table run on, by name.
 */
import type { Health } from '../types';

/** Columns the fleet table can be sorted by. */
export type SortKey =
  'name' | 'health' | 'persona' | 'provider' | 'currentUrl' | 'commands' | 'errors' | 'lastSeen' | 'connectedAt';

/** One sortable column header: which field, its heading, and its width and alignment. */
export interface Column {
  /** Field the column sorts by. */
  key: SortKey;
  /** Heading text; empty for the health dot column. */
  label: string;
  /** Classes that hide the column on narrow screens, so a phone keeps the name, status and Stop in view. */
  hide?: string;
  /** Width and alignment classes. */
  className: string;
}

/** Order the health chips appear in, healthy first. */
export const HEALTH_ORDER: Health[] = ['ok', 'stale', 'errors', 'dead'];
/** Sort rank per health: the browsers that need attention come first. */
export const HEALTH_RANK: Record<Health, number> = { errors: 0, dead: 1, stale: 2, ok: 3 };
/** Rows painted per page; a thousand rows at once would stall the table. */
export const PAGE_SIZE = 500;
/** Personas given their own chip; the rest are summed as "+N more". */
export const TOP_PERSONAS = 5;
/** An error rate at or above this percentage is shown in red. */
export const ERROR_RATE_ALERT_PCT = 5;
/** Decimal places the error rate is shown with. */
export const ERROR_RATE_DECIMALS = 1;
/** Columns the "no match" row spans: checkbox, the sortable columns and the actions. */
export const TABLE_COL_SPAN = 10;

/** The sortable columns, in display order. */
export const COLUMNS: Column[] = [
  { key: 'name', label: 'Browser', className: 'w-[28%]' },
  { key: 'health', label: 'Health', className: 'w-[17%]' },
  { key: 'currentUrl', label: 'Current page', className: '' },
  { key: 'provider', label: 'Provider', className: 'w-[17%]' },
];

/** The filter with everything cleared. */
export const NO_FILTER = { health: null, provider: null, persona: null, text: '' } as const;

/** The narrow-screen hide classes of a column, so its heading and its cells disappear together. */
export const hideClass = (key: SortKey) => COLUMNS.find((c) => c.key === key)?.hide ?? '';
