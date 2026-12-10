/** Restore dashboard destinations on refresh and keep browser Back and Forward in sync. */
import { useEffect, useRef } from 'react';
import type { Patch } from '@/lib/hooks/use-patch-state';
import { TABS, type ConsoleView, type MainTab } from './view';

/** Honor existing browser deep links as well as named project destinations. */
function locationView(): Partial<ConsoleView> {
  const params = new URLSearchParams(window.location.search);
  const tab = TABS.find((item) => item.key === params.get('tab'))?.key;
  const selected = params.get('browser');
  return tab ? { tab } : selected ? { tab: 'browsers', selected } : { tab: 'home' };
}

/** Update only destination parameters, preserving unrelated integration state. */
function pushTab(tab: MainTab) {
  if (locationView().tab === tab) return;
  const url = new URL(window.location.href);
  url.searchParams.delete('browser');
  if (tab === 'home') url.searchParams.delete('tab');
  else url.searchParams.set('tab', tab);
  window.history.pushState(window.history.state, '', url);
}

/** A history return to the initiating wizard keeps its unsaved local state mounted. */
function restoreRoute(view: ConsoleView) {
  const route = locationView();
  if (view.tab === 'settings' && view.showOnboarding && view.setupFrom === route.tab)
    return { ...route, showOnboarding: true };
  return route;
}

/** Subscribe to real history changes and restore the initial deep link. */
function listen(patch: Patch<ConsoleView>) {
  const restore = () => patch(restoreRoute);
  restore();
  window.addEventListener('popstate', restore);
  return () => window.removeEventListener('popstate', restore);
}

/** Restore the initial or historical location without writing a duplicate history entry. */
export function useDestination(tab: MainTab, patch: Patch<ConsoleView>) {
  const previous = useRef(tab);
  useEffect(() => listen(patch), [patch]);
  useEffect(() => {
    if (previous.current !== tab) pushTab(tab);
    previous.current = tab;
  }, [tab]);
}
