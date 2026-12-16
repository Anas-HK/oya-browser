/** Bound and validate the session file before allocating any native windows or navigating pages. */
import type { AppServices } from '../app/services.ts';
import { pinnedCount, reopenable } from './tab-order.ts';
import { RESTORED_TABS_MAX, WEB_URL } from './constants.ts';

/** Indices belong to this strip, never to a URL, which may appear more than once. */
export interface SavedStrip {
  /** Web pages in strip order. */
  urls: string[];
  /** Selected position before any damaged entries are removed. */
  active: number;
  /** Leading pins were absent before pinning was supported. */
  pinned?: number;
}

/** Only a matching profile can consume either the original single strip or a grouped session. */
export type SavedSession = {
  /** Never reuse pages after another profile signs in. */
  partition: string;
} & (
  | SavedStrip
  | {
      /** One independent selection and pin block per nonempty normal window. */
      windows: SavedStrip[];
      /** Last native focus, independent of an agent selecting a tab. */
      focused: number;
    }
);

/** Never navigate local files, scripted addresses or incomplete web addresses from disk. */
const webAddress = (value: unknown): value is string =>
  typeof value === 'string' && WEB_URL.test(value) && URL.canParse(value);

/** Retain the relative order within both pin groups and count only pins actually saved. */
function snapshotStrip(tabs: AppServices['tabs']): SavedStrip {
  const pages = tabs.list.filter((tab) => reopenable(tab) && webAddress(tab.url));
  const kept = [...pages.filter((tab) => tab.pinned), ...pages.filter((tab) => !tab.pinned)];
  const active = kept.findIndex((tab) => tab.id === tabs.activeTabId);
  return { urls: kept.map((tab) => tab.url), active: Math.max(active, 0), pinned: pinnedCount(kept) };
}

/** The application facade aggregates tabs for agents. Session data comes from each local manager. */
type Source = Pick<AppServices, 'persona' | 'windows' | 'tabs'>;

/** Keep single-window writes readable by previous releases. */
export function saveSession(source: Source, pending: SavedStrip[]): SavedSession {
  const { persona, windows, tabs } = source;
  const partition = persona.partitionName();
  if (!windows) return encodeSession(partition, [snapshotStrip(tabs), ...pending], 0);
  const strips = windows.normalWindows().map((scope) => ({ scope, strip: snapshotStrip(scope.tabs) }));
  const kept = strips.filter(({ strip }) => strip.urls.length);
  // A Home-only window has no saved strip. The last eligible window in native stacking order precedes it.
  const focused = kept.findIndex(({ scope }) => scope === windows.lastFocused);
  const groups = kept.map(({ strip }) => strip).concat(pending);
  return encodeSession(partition, groups, focused < 0 ? kept.length - 1 : focused);
}

/** Pending groups own no shell yet. Include them without displacing the previous native selection. */
function encodeSession(partition: string, windows: SavedStrip[], focused: number): SavedSession {
  if (windows.length <= 1) return { partition, ...(windows[0] ?? { urls: [], active: 0, pinned: 0 }) };
  return { partition, windows, focused: Math.max(focused, 0) };
}

/** Filtering must neither shift selection to a different page nor turn an unpinned page into a pin. */
function decodeStrip(strip: SavedStrip, budget: number): SavedStrip {
  const kept: Required<SavedStrip> = { urls: [], active: 0, pinned: 0 };
  const urls = Array.isArray(strip?.urls) ? strip.urls : [];
  for (const [index, url] of urls.entries()) {
    if (!webAddress(url)) continue;
    retainPage(kept, strip, index, url);
    if (kept.urls.length === budget) break;
  }
  return kept;
}

/** Rebase original indices against the surviving addresses, not the URL text. */
function retainPage(kept: Required<SavedStrip>, strip: SavedStrip, index: number, url: string): void {
  if (index === strip.active) kept.active = kept.urls.length;
  if (Number.isInteger(strip.pinned) && index < strip.pinned!) kept.pinned++;
  kept.urls.push(url);
}

/** Give the focused window first use of the global budget. Invalid indices fall back to file order. */
function focusedFirst(saved: SavedSession): SavedStrip[] {
  if (!('windows' in saved)) return [saved];
  const { windows, focused } = saved;
  if (!Array.isArray(windows)) return [];
  if (!Number.isInteger(focused) || focused < 0 || focused >= windows.length) return windows;
  return [windows[focused], ...windows.filter((_, index) => index !== focused)];
}

/** Each surviving window consumes at least one slot from the single launch-wide limit. */
export function readSession(saved: SavedSession | null, partition: string): SavedStrip[] {
  return saved?.partition === partition ? collectStrips(focusedFirst(saved)) : [];
}

/** Charge only valid pages, so a damaged entry never hides an unrelated window. */
function collectStrips(strips: SavedStrip[], remaining = RESTORED_TABS_MAX): SavedStrip[] {
  const groups: SavedStrip[] = [];
  for (const raw of strips) {
    const group = decodeStrip(raw, remaining);
    if (group.urls.length) groups.push(group);
    remaining -= group.urls.length;
    if (!remaining) break;
  }
  return groups;
}
