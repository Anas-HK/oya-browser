/** Verifies the Demos tab's states: loading, no browser, running, done, failed, needs a person and signed out. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DemosTab } from '@/components/admin/demos-tab';
import { referenceOf } from '@/components/admin/use-demos';
import { adminDemos, adminDemoRun, adminStartDemo } from '@/lib/api';
import { DEMO_POLL_MS } from '@/components/admin/constants';

const auth = { token: 'staff-token' as string | null };
vi.mock('@/components/auth-provider', () => ({ useAuth: () => auth }));
vi.mock('@/lib/api', () => ({ adminDemos: vi.fn(), adminDemoRun: vi.fn(), adminStartDemo: vi.fn() }));

/** The catalog with one desktop browser and both demos. */
const CATALOG = {
  demos: [
    { id: 'availity', label: 'Availity (mock)', summary: 'Outpatient imaging · Anna Maria · CPT 70450' },
    { id: 'carelon', label: 'Carelon (mock)', summary: 'Sinus CT · Moe Kiswani · CPT 70486' },
  ],
  browsers: [{ id: 'desk-1', name: 'MacBook' }],
};

/** Renders the tab with the catalog loaded, then presses Run demo. */
async function startDemo() {
  vi.mocked(adminDemos).mockResolvedValue(CATALOG);
  vi.mocked(adminStartDemo).mockResolvedValue({ id: 'run-1', status: 'running' });
  render(<DemosTab />);
  fireEvent.click(await screen.findByRole('button', { name: 'Run demo' }));
  await screen.findByText(/Running in MacBook/);
}

/** Lets one poll go out and its answer land. */
const poll = () => act(() => vi.advanceTimersByTimeAsync(DEMO_POLL_MS));

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  auth.token = 'staff-token';
});

describe('Demos tab', () => {
  it('says so and links the download when no desktop browser is connected', async () => {
    vi.mocked(adminDemos).mockResolvedValue({ ...CATALOG, browsers: [] });
    render(<DemosTab />);
    expect(await screen.findByText(/No Oya desktop browser is connected/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /Download Oya Browser/ }).getAttribute('href')).toBe('/downloads');
    expect(screen.queryByRole('button', { name: 'Run demo' })).toBeNull();
  });

  it('starts the chosen demo in the chosen browser, sending no prompt', async () => {
    vi.mocked(adminDemos).mockResolvedValue(CATALOG);
    vi.mocked(adminStartDemo).mockResolvedValue({ id: 'run-1', status: 'running' });
    render(<DemosTab />);
    fireEvent.click(await screen.findByRole('radio', { name: /Carelon/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Run demo' }));
    expect(adminStartDemo).toHaveBeenCalledWith('staff-token', 'carelon', 'desk-1');
    expect(await screen.findByText(/Running in MacBook/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Running…' }).hasAttribute('disabled')).toBe(true);
  });

  it('shows Done with the reference once the run succeeds', async () => {
    vi.mocked(adminDemoRun).mockResolvedValue({
      status: 'succeeded',
      result: { text: 'DONE\nSubmitted. Reference number: AV-48213, status Pended.' },
    });
    await startDemo();
    await poll();
    expect(await screen.findByText('Done. Reference AV-48213')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Run again' })).toBeTruthy();
  });

  it('shows the reason as an alert when the run fails', async () => {
    vi.mocked(adminDemoRun).mockResolvedValue({ status: 'failed', error: 'FAILED: the member search found nobody' });
    await startDemo();
    await poll();
    expect((await screen.findByRole('alert')).textContent).toContain('Failed: FAILED: the member search found nobody');
  });

  it('asks for a person and keeps polling while the run waits', async () => {
    vi.mocked(adminDemoRun).mockResolvedValue({ status: 'needs_attention', attention: { message: 'Type the code' } });
    await startDemo();
    await poll();
    expect(await screen.findByText(/Needs a person: Type the code/)).toBeTruthy();
    await poll();
    expect(vi.mocked(adminDemoRun).mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('says to sign in when the session ends mid-run', async () => {
    vi.mocked(adminDemoRun).mockRejectedValue(Object.assign(new Error('Invalid or expired token'), { status: 401 }));
    await startDemo();
    await poll();
    expect((await screen.findByRole('alert')).textContent).toContain('You were signed out');
  });

  it('shows why a start was refused', async () => {
    vi.mocked(adminDemos).mockResolvedValue(CATALOG);
    vi.mocked(adminStartDemo).mockRejectedValue(new Error('That Oya desktop browser is not connected to your account'));
    render(<DemosTab />);
    fireEvent.click(await screen.findByRole('button', { name: 'Run demo' }));
    expect((await screen.findByRole('alert')).textContent).toContain('not connected to your account');
  });
});

describe('referenceOf', () => {
  it('finds the reference a confirmation names, else its first line', () => {
    expect(referenceOf('Reference #CR-7781 created')).toBe('CR-7781');
    expect(referenceOf('**DONE** request submitted\nmore')).toBe('request submitted');
  });
});
