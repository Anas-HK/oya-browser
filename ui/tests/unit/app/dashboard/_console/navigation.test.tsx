/** The menu identifies the active destination and respects project capabilities. */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import Navigation from '@/app/dashboard/_console/navigation';
import type { Console } from '@/app/dashboard/_console/use-console';

afterEach(cleanup);

/** Navigation reads just the active tab and project capability. */
const state = (assistantsEnabled: boolean) =>
  ({ view: { tab: 'home' }, assistantsEnabled, patch: vi.fn() }) as unknown as Console;

it('marks Home and dispatches the existing workflow destination under its new label', () => {
  const c = state(false);
  render(<Navigation c={c} />);
  const nav = within(screen.getByRole('navigation', { name: 'Project navigation' }));
  expect(nav.getByRole('button', { current: 'page' }).textContent).toBe('Home');
  expect(nav.queryByRole('button', { name: 'Assistants' })).toBeNull();
  fireEvent.click(nav.getByRole('button', { name: 'Recorded workflows (Playbooks)' }));
  expect(c.patch).toHaveBeenCalledWith({ tab: 'playbooks' });
});

it('opens the compact menu with the project-enabled destinations', () => {
  render(<Navigation c={state(true)} />);
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Project menu' }));
  expect(dialog.getByRole('button', { name: 'Assistants' })).toBeTruthy();
  expect(document.activeElement).toBe(dialog.getByRole('button', { current: 'page' }));
});
