/** Horizontal project settings tabs keep section navigation above the current form. */
'use client';

import PeerTabs from '../peer-tabs';
import { SECTIONS, type Section } from './constants';

/** The same section links stay above the form at every width. */
export default function SectionTabs({
  section,
  onSelect,
}: {
  /** Currently open panel. */ section: Section;
  /** Select the panel without resetting its draft. */ onSelect: (id: Section) => void;
}) {
  return (
    <nav aria-label="Settings sections">
      <PeerTabs
        label="Settings"
        items={SECTIONS}
        selected={section}
        select={onSelect}
        tabId={(id) => 'settings-tab-' + id}
        panelId={(id) => 'settings-panel-' + id}
      />
    </nav>
  );
}
