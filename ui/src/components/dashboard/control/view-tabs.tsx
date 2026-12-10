/**
 * The Control tab's header strip: one tab per view, and a manual refresh.
 */
import PeerTabs from '../peer-tabs';
import { VIEWS } from './constants';
import type { View } from './types';

/** Tab strip props. */
interface Props {
  /** The view on screen. */
  view: View;
  /** Switches view. */
  onView: (view: View) => void;
}

/** Tabs for each Control view, with Refresh at the far end. */
export default function ViewTabs({ view, onView }: Props) {
  return (
    <PeerTabs
      label="Control views"
      items={VIEWS.map((v) => ({ id: v.key, label: v.label }))}
      selected={view}
      select={onView}
      tabId={(id) => 'activity-tab-' + id}
      panelId={() => 'activity-panel'}
    />
  );
}
