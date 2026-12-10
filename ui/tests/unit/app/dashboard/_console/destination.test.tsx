/** Deep links, project navigation and browser history use the same visible destination. */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { useDestination } from '@/app/dashboard/_console/destination';
import { INITIAL_VIEW } from '@/app/dashboard/_console/view';
import { usePatchState } from '@/lib/hooks/use-patch-state';

afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/dashboard');
});
it('restores Settings, updates the address when leaving and returns on popstate', () => {
  history.replaceState(null, '', '/dashboard?tab=settings');
  const { result } = renderHook(() => {
    const [view, patch] = usePatchState(INITIAL_VIEW);
    useDestination(view.tab, patch);
    return { view, patch };
  });
  expect(result.current.view.tab).toBe('settings');
  act(() => result.current.patch({ tab: 'assistants' }));
  expect(location.search).toBe('?tab=assistants');
  act(() => {
    history.replaceState(null, '', '/dashboard?tab=settings');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(result.current.view.tab).toBe('settings');
});
