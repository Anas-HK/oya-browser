/** Home keeps the agent prompt independent of project credentials and clipboard permission. */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ProjectHome from '@/app/dashboard/_console/project-home';

vi.mock('@/components/auth-provider', () => ({ useAuth: () => ({ token: null }) }));
afterEach(cleanup);

it('copies the visible desktop setup prompt without a credential', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<ProjectHome projectId={null} />);
  fireEvent.click(screen.getByRole('button', { name: 'Copy setup prompt' }));
  expect(await screen.findByText('Prompt copied')).toBeTruthy();
  expect(writeText).toHaveBeenCalledWith(screen.getByText(/^Install Oya Browser on this computer/).textContent);
});

it('offers manual copy when the clipboard is unavailable', async () => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  render(<ProjectHome projectId={null} />);
  fireEvent.click(screen.getByRole('button', { name: 'Copy setup prompt' }));
  expect(await screen.findByText('Select the prompt and copy it manually.')).toBeTruthy();
});
