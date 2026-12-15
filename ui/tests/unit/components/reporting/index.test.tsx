/** Reporting views protect the one-time credential and require an explicit staff decision. */
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { Reporting } from '@/components/reporting';
const auth = { token: 'one', user: { id: 'first' } };
const api = { servers: vi.fn(), registrations: vi.fn(), register: vi.fn(), revoke: vi.fn(), suppress: vi.fn() };
vi.mock('@/components/auth-provider', () => ({ useAuth: () => auth }));
vi.mock('@/lib/api', () => ({ reportingFor: () => api }));
const row = { id: '40e49125-a928-4adb-a61f-92ac3a966213', name: 'East', operator: 'ops@example.test' };
beforeEach(() => {
  auth.token = 'one';
  auth.user.id = 'first';
  vi.clearAllMocks();
  api.servers.mockResolvedValue([]);
  api.registrations.mockResolvedValue([row]);
  api.register.mockResolvedValue({ credential: 'sample' });
  api.revoke.mockResolvedValue({});
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const enter = (field: string, value: string) => fireEvent.change(screen.getByLabelText(field), { target: { value } });
it('drops the one-time credential immediately on account change', async () => {
  const { rerender } = render(<Reporting />);
  enter('Server name', 'East');
  fireEvent.click(screen.getByText('Register server'));
  await screen.findByDisplayValue('sample');
  expect(api.register).toHaveBeenCalledWith('East', expect.any(String));
  auth.token = 'renewed';
  rerender(<Reporting />);
  expect(screen.getByDisplayValue('sample')).toBeTruthy();
  auth.token = 'two';
  auth.user.id = 'second';
  rerender(<Reporting />);
  expect(screen.queryByDisplayValue('sample')).toBeNull();
  await screen.findByText('No registered servers.');
});
it('confirms the exact registration before revoking it', async () => {
  api.servers.mockResolvedValue([row]);
  render(<Reporting />);
  fireEvent.click(await screen.findByText('Revoke'));
  expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining(row.id));
  expect(api.revoke).toHaveBeenCalledWith(row.id);
  await screen.findByText('Awaiting first authenticated report');
});
it('keeps support input on failure and clears it on confirmed success', async () => {
  api.suppress.mockRejectedValueOnce(Error()).mockResolvedValueOnce({});
  render(<Reporting staff />);
  await screen.findByText(/ops@example.test/);
  enter('Installation ID', row.id);
  enter('Reason', 'Requested by customer');
  fireEvent.click(screen.getByText('Stop reporting'));
  await screen.findByText(/Couldn’t stop reporting/);
  expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining(row.id));
  expect(screen.getByDisplayValue(row.id)).toBeTruthy();
  fireEvent.click(screen.getByText('Stop reporting'));
  await screen.findByText(/Reporting stopped for/);
  expect(api.suppress).toHaveBeenCalledWith(row.id, 'Requested by customer');
  expect(screen.queryByDisplayValue(row.id)).toBeNull();
});
it('does nothing when staff cancel the confirmation', async () => {
  vi.mocked(window.confirm).mockReturnValue(false);
  render(<Reporting staff />);
  await screen.findByText(/ops@example.test/);
  enter('Installation ID', row.id);
  enter('Reason', 'Request');
  fireEvent.click(screen.getByText('Stop reporting'));
  expect(api.suppress).not.toHaveBeenCalled();
});

it('can reuse a server name after revoking a registration whose response was lost', async () => {
  api.register.mockImplementationOnce(async (name, id) => {
    api.servers.mockResolvedValue([{ id, name }]);
    throw Error('response lost');
  });
  render(<Reporting />);
  enter('Server name', 'East');
  fireEvent.click(screen.getByText('Register server'));
  fireEvent.click(await screen.findByText('Revoke'));
  await screen.findByText('Awaiting first authenticated report');
  fireEvent.click(screen.getByText('Register server'));
  await screen.findByDisplayValue('sample');
  expect(api.register.mock.calls[1][1]).not.toBe(api.register.mock.calls[0][1]);
});
