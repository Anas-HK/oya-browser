/** Home keeps the agent prompt independent of project credentials and clipboard permission. */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import ProjectHome from '@/app/dashboard/_console/project-home';

vi.mock('@/components/auth-provider', () => ({ useAuth: () => ({ token: null }) }));
afterEach(cleanup);

it('links the visible compliance statuses to the enterprise Trust Center before the setup cards', () => {
  render(<ProjectHome projectId={null} />);
  const link = screen.getByRole('link', { name: 'Oya Trust Center HIPAA compliant SOC 2 Type II audit in progress' });
  expect(link.getAttribute('href')).toBe('https://enterprise.oyabrowser.com/trust');
  const heading = screen.getByRole('heading', { name: 'Project home' });
  const setup = screen.getByRole('heading', { name: 'Connect your desktop browser' });
  expect(heading.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(link.compareDocumentPosition(setup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  for (const label of ['HIPAA compliant', 'SOC 2 Type II audit in progress']) {
    expect(within(link).getByText(label).previousElementSibling?.matches('svg[aria-hidden="true"]')).toBe(true);
  }
});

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
