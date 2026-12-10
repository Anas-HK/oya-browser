/**
 * The console below the header: banners, tabs, the fleet strip, the open
 * tab's content and the selected browser's panel.
 */
'use client';

import { useLayoutEffect, useRef } from 'react';
import { ProviderNavigation } from '@/components/dashboard/settings/provider-navigation';
import SettingsPage from '@/components/dashboard/settings-page';
import PlaygroundTab from '@/components/dashboard/playground-tab';
import ProjectHome from './project-home';
import FleetStrip from '@/components/dashboard/fleet-strip';
import FleetTable from '@/components/dashboard/fleet-table';
import BrowserPanel from '@/components/dashboard/browser-panel';
import PersonasTab from '@/components/dashboard/personas-tab';
import ControlTab from '@/components/dashboard/control-tab';
import PlaybooksTab from '@/components/dashboard/playbooks-tab';
import AssistantsTab from '@/components/dashboard/assistants-tab';
import RoutinesTab from '@/components/dashboard/routines-tab';
import DesktopBanner from '@/components/dashboard/desktop-banner';
import { isOyaProvider } from '@/components/dashboard/config';
import type { Console } from './use-console';

/** Every part gets the whole console. */
interface Props {
  /** The console's state and actions. */
  c: Console;
}

/** The desktop banner (for an Oya provider the desktop has not been seen on) and the refresh error. */
function Notices({ c }: Props) {
  const cloudProvider = !!c.config && isOyaProvider(c.config.browser_provider);
  const needsDesktop = cloudProvider && !c.config?.desktop_seen_at && !c.view.bannerDismissed;
  return (
    <>
      {needsDesktop && <DesktopBanner apiKey={c.apiKey} onDismiss={() => c.patch({ bannerDismissed: true })} />}
      {c.loadError && (
        <div
          role="alert"
          className="flex items-center gap-3 border-b border-red/30 bg-red/10 px-6 py-2 text-sm text-red"
        >
          <span className="flex-1">Could not refresh browsers: {c.loadError}. Showing the last received state.</span>
          <button className="btn-ghost" onClick={c.fetchBrowsers}>
            Retry
          </button>
        </div>
      )}
    </>
  );
}

/** The browsers tab: the fleet table. */
function BrowsersTab({ c }: Props) {
  const { view, patch } = c;
  return (
    <FleetTable
      summary={<FleetStrip fleet={c.fleet} rate={c.rate} filter={view.filter} onFilter={c.onFilter} />}
      loading={!c.browsersLoaded && !c.loadError}
      unavailable={!c.browsers.length && !!c.loadError}
      rows={c.browsers}
      selectedId={view.selected}
      onSelect={(selected) => patch({ selected })}
      checked={view.checked}
      onChecked={(checked) => patch({ checked })}
      filter={view.filter}
      onFilter={c.onFilter}
      onStop={c.requestStop}
      onStart={() => patch({ showStart: true })}
      onConnect={(connectId) => patch({ connectId })}
      onScreenshot={c.screenshotOf}
      onCode={() => patch({ showCode: true })}
      apiKey={c.apiKey}
      filterRef={c.filterRef}
      now={c.now}
    />
  );
}

/** Return each newly opened destination to its heading without remounting the task runner. */
function usePageScroll(destination: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current) ref.current.scrollTop = 0;
  }, [destination]);
  return ref;
}

/** Refresh model choices whenever the originating assistant regains the page, including browser Back. */
function useAssistantReturn(c: Console) {
  const pending = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    if (c.view.tab === 'settings') pending.current = c.view.settingsOrigin?.resume;
    else {
      if (c.view.tab === 'assistants') pending.current?.();
      pending.current = undefined;
    }
  }, [c.view.tab, c.view.settingsOrigin]);
}

/** Retain the originating assistant editor during a provider setup visit. */
function AssistantDestination({ c }: Props) {
  useAssistantReturn(c);
  const { view, patch } = c;
  const active = view.tab === 'assistants';
  if (!c.assistantsEnabled || !(active || (view.tab === 'settings' && view.settingsOrigin))) return null;
  return (
    <ProviderNavigation.Provider
      value={(provider, label, resume) =>
        patch({
          tab: 'settings',
          settingsProvider: provider,
          settingsOrigin: { label, resume },
          settingsSection: undefined,
        })
      }
    >
      <div hidden={!active}>
        <AssistantsTab apiKey={c.apiKey} />
      </div>
    </ProviderNavigation.Provider>
  );
}

/** Return to a specific task when settings was opened on its behalf. */
function SettingsDestination({ c }: Props) {
  const { view, patch } = c;
  const setup = () =>
    patch({
      tab: view.setupFrom ?? 'home',
      showOnboarding: true,
      settingsOrigin: undefined,
      settingsProvider: undefined,
    });
  const origin = view.settingsOrigin;
  const resume = () => {
    patch({ tab: 'assistants', settingsOrigin: undefined, settingsProvider: undefined });
  };
  const back = origin
    ? { label: 'Back to ' + origin.label, go: resume }
    : view.showOnboarding
      ? { label: 'Back to setup', go: setup }
      : undefined;
  if (!c.apiKey)
    return (
      <div className="project-frame">
        <h1>Settings</h1>
        <p>Choose a project to view its settings.</p>
      </div>
    );
  return (
    <SettingsPage
      apiKey={c.apiKey}
      projectId={c.project}
      initialSection={view.settingsSection}
      initialProvider={view.settingsProvider}
      onSaved={c.fetchConfig}
      onRerunSetup={setup}
      back={back}
    />
  );
}

/** The open tab's content. */
function TabContent({ c }: Props) {
  const { view, patch, apiKey, project } = c;
  const scope = project ?? apiKey;
  const scroll = usePageScroll(view.tab);
  return (
    <div className="project-scroll flex-1" ref={scroll}>
      <PlaygroundTab
        key={`lab:${scope}`}
        projectId={project}
        tab={view.tab}
        onRetry={c.fetchBrowsers}
        apiKey={apiKey}
        browsers={c.browsers}
        loaded={c.browsersLoaded}
        loadError={c.loadError}
        onStart={() => patch({ showStart: true })}
      />
      {view.tab === 'home' && <ProjectHome key={scope} projectId={project} />}
      {view.tab === 'browsers' && <BrowsersTab c={c} />}
      {view.tab === 'personas' && (
        <PersonasTab
          key={scope}
          apiKey={apiKey}
          browsers={c.browsers}
          personas={c.personas}
          status={c.personasStatus}
          refresh={c.fetchPersonas}
          openId={view.openPersona}
          onOpen={(openPersona) => patch({ openPersona })}
          onShowBrowsers={c.showBrowsersFor}
          now={c.now}
        />
      )}
      {view.tab === 'playbooks' && (
        <PlaybooksTab key={scope} apiKey={apiKey} browsers={c.browsers} personas={c.personas} now={c.now} />
      )}
      <AssistantDestination c={c} key={'assistant:' + scope} />
      {view.tab === 'settings' && <SettingsDestination key={'settings:' + scope} c={c} />}
      {view.tab === 'routines' && <RoutinesTab key={scope} apiKey={apiKey} now={c.now} personas={c.personas} />}
      {view.tab === 'control' && (
        <div className="min-w-0">
          <ControlTab key={scope} apiKey={apiKey} />
        </div>
      )}
    </div>
  );
}

/** The selected browser's panel; on narrow screens an overlay that closes on a backdrop click. */
function SelectedBrowser({ c }: Props) {
  const { view, patch } = c;
  if (!(view.tab === 'browsers' && view.selected)) return null;
  const scope = c.project ?? c.apiKey;
  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-ink/50 lg:static lg:z-auto lg:bg-transparent"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) patch({ selected: null });
      }}
    >
      <BrowserPanel
        key={`${scope}:${view.selected}`}
        apiKey={c.apiKey}
        browserId={view.selected}
        onClose={() => patch({ selected: null })}
        onStop={c.requestStop}
        onOpenPersona={(openPersona) => patch({ openPersona })}
        onConnect={(connectId) => patch({ connectId })}
        urlRef={c.urlRef}
        now={c.now}
      />
    </div>
  );
}

/** Everything below the header once onboarding is done. */
export function ConsoleBody({ c }: Props) {
  return (
    <>
      <Notices c={c} />
      <div className="flex min-h-0 min-w-0 flex-1">
        <TabContent c={c} />
        <SelectedBrowser c={c} />
      </div>
    </>
  );
}
