/** Switch narrow workspace panes without rebuilding the editor or its undo history. */
import { useCallback, useState } from 'react';
import { SDK_SPLIT_WIDTH } from './constants';

/** Names and DOM targets for the three workspace regions. */
const PANES = { code: 'Code', live: 'Live view', output: 'Output' } as const;
/** An addressable part of the workspace. */
type Pane = keyof typeof PANES;

/** Measure the space left by the console rail, including when the window is resized. */
function observe(node: HTMLDivElement, set: (compact: boolean) => void) {
  const measure = () => set(node.clientWidth > 0 && node.clientWidth < SDK_SPLIT_WIDTH);
  measure();
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(measure);
  observer.observe(node);
  return () => observer.disconnect();
}

/** Wait for layout before subscribing to frames on a restored session. */
export function useWorkspacePanes() {
  const [compact, setCompact] = useState<boolean | null>(null);
  const [pane, select] = useState<Pane>('live');
  const measure = useCallback((node: HTMLDivElement | null) => (node ? observe(node, setCompact) : undefined), []);
  const hidden = (which: Pane) => compact === true && pane !== which;
  return { measure, compact, pane, select, hidden, stream: compact !== null && !hidden('live') };
}

/** Native radio controls expose one keyboard stop and arrow navigation across panes. */
export function PanePicker({ pane, select }: Pick<ReturnType<typeof useWorkspacePanes>, 'pane' | 'select'>) {
  return (
    <fieldset className="sdk-picker">
      <legend className="sr-only">Playground pane</legend>
      {(Object.keys(PANES) as Pane[]).map((id) => (
        <label key={id}>
          <input
            type="radio"
            className="sr-only"
            name="sdk-pane"
            checked={id === pane}
            aria-controls={`sdk-${id}`}
            onChange={() => select(id)}
          />
          {PANES[id]}
        </label>
      ))}
    </fieldset>
  );
}
