/** Shared dashboard tabs keep placement, selection and keyboard interaction consistent. */
import type { KeyboardEvent } from 'react';
import { nextTab } from './settings/tabs';

/** A stable view identifier and its user-facing name. */
interface Item<T extends string> {
  /** Value owned by the destination. */ id: T;
  /** Visible tab label. */ label: string;
}
/** The destination keeps its own panel and state while this control manages navigation. */
interface Props<T extends string> {
  /** Navigation landmark name. */ label: string;
  /** Available views in reading order. */ items: readonly Item<T>[];
  /** Visible view. */ selected: T;
  /** Select a peer without recreating the parent. */ select: (id: T) => void;
  /** Associates each control with its existing panel. */ tabId: (id: T) => string;
  /** Names the controlled panel. */ panelId: (id: T) => string;
}

/** Move focus with selection, including when tabs wrap on phones. */
function move<T extends string>(e: KeyboardEvent<HTMLDivElement>, p: Props<T>) {
  const next = nextTab(
    e.key,
    p.items.findIndex((item) => item.id === p.selected),
    p.items.length,
  );
  if (next === null) return;
  e.preventDefault();
  p.select(p.items[next].id);
  e.currentTarget.querySelectorAll('button')[next]?.focus();
}

/** Render one wrapping horizontal tab strip at every viewport width. */
export default function PeerTabs<T extends string>(p: Props<T>) {
  return (
    <div
      className="peer-tabs"
      role="tablist"
      aria-orientation="horizontal"
      aria-label={p.label}
      onKeyDown={(event) => move(event, p)}
    >
      {p.items.map(({ id, label }) => (
        <button
          type="button"
          role="tab"
          id={p.tabId(id)}
          key={id}
          aria-controls={p.panelId(id)}
          aria-selected={id === p.selected}
          tabIndex={id === p.selected ? 0 : -1}
          onClick={() => p.select(id)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
