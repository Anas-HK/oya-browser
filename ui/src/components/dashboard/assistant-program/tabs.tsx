/** Keep Overview and its private test conversation mounted while editing assistant logic. */
'use client';
import { useState, type ReactNode } from 'react';
import PeerTabs from '../peer-tabs';
import dynamic from 'next/dynamic';
const Authoring = dynamic(() => import('./workspace'), { loading: () => <p role="status">Loading editor…</p> });
const tabs = ['Overview', 'Events', 'Tools'] as const;
/** Supported assistant authoring surface. */ export type Tab = (typeof tabs)[number];
/** State and callbacks supplied by the owning editor. */ interface Props {
  /** Overview content to keep mounted. */ children: ReactNode;
  /** Stable project-scoped identifier. */ id: string;
  /** Active project credential for authenticated requests. */ apiKey: string;
  /** Allow inspection without changing the definition. */ readOnly: boolean;
}
/** Arrow keys navigate among the assistant's three work areas. */
export function ProgramTabs({ children, ...props }: Props) {
  const [tab, setTab] = useState<Tab>('Overview');
  const [opened, open] = useState(false);
  const choose = (next: Tab) => {
    setTab(next);
    if (next !== 'Overview') open(true);
  };
  return (
    <>
      <PeerTabs
        label="Assistant settings"
        items={tabs.map((id) => ({ id, label: id }))}
        selected={tab}
        select={choose}
        tabId={(id) => props.id + id}
        panelId={(id) => props.id + id + '-panel'}
      />
      <div
        role="tabpanel"
        aria-labelledby={props.id + 'Overview'}
        id={props.id + 'Overview-panel'}
        hidden={tab !== 'Overview'}
      >
        {children}
      </div>
      {opened && (
        <div hidden={tab === 'Overview'}>
          <Authoring {...props} tab={tab === 'Overview' ? 'Events' : tab} />
        </div>
      )}
    </>
  );
}
