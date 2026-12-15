/**
 * The fleet console. A thousand browsers in a table with their health, one
 * of them open on the right, and a keyboard to move between them. The state
 * lives in _console/use-console.ts; the parts render from it.
 */
'use client';

import { useLayoutEffect, useRef } from 'react';
import { useAuth } from '@/components/auth-provider';
import Header from '@/components/dashboard/header';
import Onboarding from '@/components/dashboard/onboarding';
import Navigation from './_console/navigation';
import { TABS } from './_console/view';
import styles from './_console/workspace.module.css';
import { ConsoleBody } from './_console/console-body';
import { ConsoleDialogs } from './_console/console-dialogs';
import { useConsole } from './_console/use-console';
import { useConnectDesktop } from '@/components/dashboard/hooks/use-connect-desktop';

/** Return keyboard focus to the setup shortcut when the retained wizard becomes visible again. */
function useSetupFocus(settings: boolean, setup: boolean) {
  const prior = useRef(settings);
  useLayoutEffect(() => {
    if (prior.current && setup)
      document.querySelector<HTMLButtonElement>('.console-toolbar [aria-label="Settings"]')?.focus();
    prior.current = settings;
  }, [settings, setup]);
}

/** The console page. */
export default function DashboardPage() {
  const c = useConsole();
  const { view, patch, apiKey, config } = c;
  useConnectDesktop(apiKey, useAuth().token);
  const onboarding = view.showOnboarding && config && apiKey;
  const inSetup = onboarding && view.tab !== 'settings';
  useSetupFocus(view.tab === 'settings', Boolean(inSetup));
  const destination = inSetup ? 'Project setup' : TABS.find((item) => item.key === view.tab)!.label;
  return (
    <div className={`workspace-page console-shell ${styles.shell}`}>
      <Header
        apiKey={apiKey}
        setApiKey={c.openProject}
        destination={destination}
        onOpenSettings={
          inSetup
            ? () =>
                patch({
                  tab: 'settings',
                  settingsSection: undefined,
                  settingsOrigin: undefined,
                  settingsProvider: undefined,
                })
            : undefined
        }
      />
      {!inSetup && <Navigation c={c} />}
      <main id="console-destination" tabIndex={-1} aria-label={destination} className={styles.content}>
        {onboarding && (
          <div hidden={!inSetup} className="min-h-0 overflow-auto">
            <Onboarding
              key={c.project ?? apiKey}
              apiKey={apiKey}
              projectId={c.project}
              config={config}
              personas={c.personas}
              browsers={c.browsers}
              onDone={() => (
                patch({ showOnboarding: false, tab: view.selected ? 'browsers' : 'home' }),
                c.fetchConfig()
              )}
            />
          </div>
        )}
        {!inSetup && <ConsoleBody c={c} />}
      </main>
      <ConsoleDialogs c={c} />
    </div>
  );
}
