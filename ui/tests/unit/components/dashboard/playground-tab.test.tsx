/** Project members can preview and edit examples before explicitly submitting to their chosen browser. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RUN_REQUEST_TIMEOUT_MS } from '@/components/dashboard/playground/constants';
import { ApiError } from '@/lib/api-client';
import PlaygroundTab from '@/components/dashboard/playground-tab';
import { getRun, respondToRun, startShowcase } from '@/components/dashboard/playbooks/api';
import { RUN_POLL_MS } from '@/components/dashboard/playbooks/constants';
import type { BrowserRow } from '@/components/dashboard/types';
import type { RunInfo } from '@/components/dashboard/playbooks/types';

const fakes = vi.hoisted(() => ({ toast: vi.fn(), pair: vi.fn(), token: 'session' as string | null }));
vi.mock('@/components/dashboard/toast', () => ({ useToast: () => fakes.toast }));
vi.mock('@/components/dashboard/config', () => ({ desktopSignInUrl: fakes.pair }));
vi.mock('@/components/auth-provider', () => ({ useAuth: () => ({ token: fakes.token }) }));
vi.mock('@/components/dashboard/playbooks/api', () => ({
  getRun: vi.fn(),
  respondToRun: vi.fn(),
  startShowcase: vi.fn(),
}));
const props = {
  tab: 'demos',
  apiKey: 'project-a',
  browsers: [{ id: 'b1', name: 'My browser', health: 'ok', provider: 'oya-desktop' } as BrowserRow],
  loaded: true,
  loadError: null,
  onStart: vi.fn(),
  onRetry: vi.fn(),
};
const running: RunInfo = { id: 'run-one', status: 'running', attention: null };
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  fakes.token = 'session';
  vi.useRealTimers();
});

/** Select a real project target and submit the editable text. */
function submit() {
  fireEvent.click(screen.getByRole('button', { name: 'See Read a page title live' }));
}

/** Advance the fixed polling interval without a real network or clock. */
const poll = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(RUN_POLL_MS);
  });

it('puts the training portal cards before the web examples in reading order', () => {
  render(<PlaygroundTab {...props} />);
  expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual([
    'Training portals',
    'Web examples',
  ]);
  const lists = screen.getAllByRole('list');
  const names = lists.map((list) =>
    within(list)
      .getAllByRole('listitem')
      .map((card) => within(card).getByRole('heading', { level: 3 }).textContent),
  );
  expect(names).toEqual([
    ['Availity', 'Carelon', 'RadMD'],
    ['Read a page title', 'Amazon product search', 'Zillow listing search'],
  ]);
});

it.each([
  ['Read a page title', '/showcase/docs.mp4'],
  ['Amazon product search', '/showcase/amazon.mp4'],
  ['Zillow listing search', '/showcase/zillow.mp4'],
  ['Availity', '/prior-auth.mp4'],
  ['Carelon', '/showcase/carelon.mp4'],
  ['RadMD', '/showcase/radmd.mp4'],
])('opens the %s recording without a desktop and returns focus to its card', (name, src) => {
  render(<PlaygroundTab {...props} browsers={[]} />);
  expect(document.querySelector('video')).toBeNull();
  expect(document.querySelectorAll('img[src^="/showcase/"]')).toHaveLength(6);
  const watch = screen.getByRole('button', { name: 'Watch recording of ' + name, description: /Recording length 0:/ });
  watch.focus();
  fireEvent.click(watch);
  expect(screen.getByLabelText(name + ' recording').getAttribute('src')).toBe(src);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(watch);
  expect(startShowcase).not.toHaveBeenCalled();
});

it('starts a portal in one click on the sole connected desktop', async () => {
  render(<PlaygroundTab {...props} />);
  vi.mocked(startShowcase).mockResolvedValue(running);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'See Carelon live' })));
  expect(startShowcase).toHaveBeenCalledWith('project-a', 'b1', 'carelon', expect.anything());
  expect(screen.queryByLabelText('Sandbox URL')).toBeNull();
});

it('requires a choice between two desktops', async () => {
  render(
    <PlaygroundTab {...props} browsers={[...props.browsers, { ...props.browsers[0], id: 'b2', name: 'Other' }]} />,
  );
  fireEvent.click(screen.getAllByRole('button', { name: 'Choose desktop' })[0]);
  expect(document.activeElement).toBe(screen.getByLabelText('Oya Desktop'));
  expect(startShowcase).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Oya Desktop'), { target: { value: 'b2' } });
  vi.mocked(startShowcase).mockResolvedValue(running);
  await act(async () => submit());
  expect(startShowcase).toHaveBeenCalledWith('project-a', 'b2', 'docs', expect.anything());
});

it('follows one run across navigation, accepts a reply and displays the returned text', async () => {
  vi.useFakeTimers();
  vi.mocked(startShowcase).mockResolvedValue(running);
  vi.mocked(getRun)
    .mockResolvedValueOnce({
      ...running,
      status: 'needs_attention',
      attention: { id: 'help-one', reason: 'agent', message: 'Which section?', liveViewUrl: '' },
    })
    .mockResolvedValueOnce({ ...running, status: 'succeeded', result: { text: 'Documentation' } });
  const page = render(<PlaygroundTab {...props} />);
  await act(async () => submit());
  page.rerender(<PlaygroundTab {...props} tab="home" />);
  await poll();
  page.rerender(<PlaygroundTab {...props} />);
  const card = screen.getByRole('heading', { name: 'Read a page title' }).closest('li')!;
  expect(within(card).getByText('Which section?')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'Overview' } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Reply' })));
  expect(respondToRun).toHaveBeenCalledWith('project-a', 'run-one', 'Overview', 'help-one', expect.anything());
  await poll();
  expect(screen.getByText('Documentation')).toBeTruthy();
  await poll();
  expect(getRun).toHaveBeenCalledTimes(2);
  expect(startShowcase).toHaveBeenCalledTimes(1);
});

it('retains the accepted run during a status outage', async () => {
  vi.useFakeTimers();
  vi.mocked(startShowcase).mockResolvedValue(running);
  vi.mocked(getRun)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ...running, status: 'failed', error: 'Model unavailable' });
  render(<PlaygroundTab {...props} />);
  await act(async () => submit());
  await poll();
  expect(screen.getByRole('alert').textContent).toContain('Retrying');
  await poll();
  expect(screen.getByText('Model unavailable')).toBeTruthy();
  expect(startShowcase).toHaveBeenCalledOnce();
});

it('drops late starts and selected targets when the project switches', async () => {
  let resolve!: (value: RunInfo) => void;
  vi.mocked(startShowcase).mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const page = render(<PlaygroundTab key="one" {...props} />);
  submit();
  fireEvent.click(screen.getAllByRole('button', { name: 'View run' })[0]);
  page.rerender(<PlaygroundTab key="two" {...props} apiKey="project-b" browsers={[]} />);
  await act(async () => resolve(running));
  expect(startShowcase).toHaveBeenCalledOnce();
  expect(screen.queryByText('Run run-one')).toBeNull();
  expect(screen.getAllByRole('button', { name: 'Connect to run live' }).length).toBeGreaterThan(0);
});

it('preserves the draft after an uncertain submit and never retries automatically', async () => {
  vi.mocked(startShowcase).mockRejectedValue(new Error('network interrupted'));
  render(<PlaygroundTab {...props} />);
  await act(async () => submit());
  expect(screen.getByRole('alert').textContent).toContain('Could not confirm');
  expect(startShowcase).toHaveBeenCalledOnce();
  expect(getRun).not.toHaveBeenCalled();
});

it('keeps the run ID and releases the form when the server expires its run record', async () => {
  vi.useFakeTimers();
  vi.mocked(startShowcase).mockResolvedValue(running);
  vi.mocked(getRun).mockRejectedValue(new ApiError('No such run', 404, null));
  render(<PlaygroundTab {...props} />);
  await act(async () => submit());
  await poll();
  await poll();
  expect(screen.getByText('Run run-one')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toContain('no longer has');
  expect((screen.getByRole('button', { name: 'See Read a page title live' }) as HTMLButtonElement).disabled).toBe(
    false,
  );
  expect(getRun).toHaveBeenCalledOnce();
  expect(startShowcase).toHaveBeenCalledOnce();
});

it('clears an unsent answer when another client resolves the handoff', async () => {
  vi.useFakeTimers();
  const paused = {
    ...running,
    status: 'needs_attention' as const,
    attention: { reason: 'agent' as const, id: 'first', message: 'First question?' },
  };
  vi.mocked(startShowcase).mockResolvedValue(paused);
  vi.mocked(getRun)
    .mockResolvedValueOnce(running)
    .mockResolvedValueOnce({ ...paused, attention: { ...paused.attention, id: 'second', message: 'Next question?' } });
  render(<PlaygroundTab {...props} />);
  await act(async () => submit());
  fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'First answer' } });
  await poll();
  await poll();
  expect((screen.getByLabelText('Reply') as HTMLInputElement).value).toBe('');
  expect(respondToRun).not.toHaveBeenCalled();
});

/** A stalled network body rejects only when fetch receives an abort signal. */
const stalled = <T,>(signal?: AbortSignal) =>
  new Promise<T>((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }));
it('releases an unconfirmed start after its deadline without starting again', async () => {
  vi.useFakeTimers();
  vi.mocked(startShowcase).mockImplementation((_key, _id, _task, signal) => stalled(signal));
  render(<PlaygroundTab {...props} />);
  submit();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(RUN_REQUEST_TIMEOUT_MS);
  });
  expect(screen.getByRole('alert').textContent).toContain('Could not confirm');
  expect((screen.getByRole('button', { name: 'See Read a page title live' }) as HTMLButtonElement).disabled).toBe(
    false,
  );
  expect(startShowcase).toHaveBeenCalledOnce();
});

it('resumes polling after a stalled read and a stalled reply without repeating either write', async () => {
  vi.useFakeTimers();
  const paused = {
    ...running,
    status: 'needs_attention' as const,
    attention: { id: 'handoff', reason: 'agent' as const, message: 'Ready?' },
  };
  vi.mocked(startShowcase).mockResolvedValue(running);
  vi.mocked(getRun)
    .mockImplementationOnce((_key, _id, signal) => stalled(signal))
    .mockResolvedValueOnce(paused)
    .mockResolvedValueOnce({ ...running, status: 'succeeded', result: { text: 'Reached the end' } });
  vi.mocked(respondToRun).mockImplementation((_key, _id, _reply, _attention, signal) => stalled(signal));
  render(<PlaygroundTab {...props} />);
  await act(async () => submit());
  await poll();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(RUN_REQUEST_TIMEOUT_MS);
  });
  await poll();
  fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(RUN_REQUEST_TIMEOUT_MS);
  });
  await poll();
  expect(screen.getByText('Reached the end')).toBeTruthy();
  expect(startShowcase).toHaveBeenCalledOnce();
  expect(respondToRun).toHaveBeenCalledOnce();
});

it('offers pairing on the card and installation in setup until a desktop connects', async () => {
  let refuse!: (error: Error) => void;
  fakes.pair.mockImplementation(
    () =>
      new Promise((_, reject) => {
        refuse = reject;
      }),
  );
  const page = render(<PlaygroundTab {...props} browsers={[]} />);
  const buttons = screen
    .getAllByRole('listitem')
    .map((card) => within(card).getByRole('button', { name: 'Connect to run live' }));
  expect(screen.getByRole('link', { name: 'Download Oya Desktop' }).getAttribute('href')).toBe('/downloads');
  expect(buttons.every((button) => button.classList.contains('showcase-pair'))).toBe(true);
  fireEvent.click(buttons[0]);
  fireEvent.click(buttons[1]);
  expect(fakes.pair).toHaveBeenCalledExactlyOnceWith('project-a', 'default', undefined, expect.any(AbortSignal));
  expect(buttons[1].textContent).toBe('Opening Oya Desktop…');
  await act(async () => refuse(new Error('Pairing failed')));
  expect(buttons[0].textContent).toBe('Connect to run live');
  page.rerender(<PlaygroundTab {...props} />);
  expect(buttons[0].textContent).toBe('See it live');
  expect(screen.getByText('Oya Desktop connected').getAttribute('aria-live')).toBe('polite');
  expect(startShowcase).not.toHaveBeenCalled();
});

it('ignores pending pairing results after switching projects', async () => {
  let accept!: (url: string) => void;
  fakes.pair.mockImplementation(
    () =>
      new Promise((resolve) => {
        accept = resolve;
      }),
  );
  const page = render(<PlaygroundTab {...props} browsers={[]} />);
  fireEvent.click(screen.getAllByRole('button', { name: 'Connect to run live' })[0]);
  page.rerender(<PlaygroundTab {...props} browsers={[]} apiKey="project-b" />);
  await act(async () => accept('#stale-project'));
  expect(window.location.hash).not.toBe('#stale-project');
  expect(fakes.toast).not.toHaveBeenCalled();
  expect(within(screen.getAllByRole('listitem')[0]).getByRole('button', { name: 'Connect to run live' })).toBeTruthy();
});

it('offers a real retry even if the initial desktop fetch failed', () => {
  const page = render(<PlaygroundTab {...props} loaded={false} loadError="offline" />);
  fireEvent.click(screen.getAllByRole('button', { name: 'Retry' })[0]);
  expect(props.onRetry).toHaveBeenCalledOnce();
  page.rerender(<PlaygroundTab {...props} loaded={false} />);
  expect(screen.getAllByRole('button', { name: 'Checking desktops…' })[0].getAttribute('aria-disabled')).toBe('true');
  expect(startShowcase).not.toHaveBeenCalled();
});

it('returns the user to desktop selection after the selected desktop leaves', () => {
  const page = render(<PlaygroundTab {...props} browsers={[...props.browsers, { ...props.browsers[0], id: 'b2' }]} />);
  fireEvent.change(screen.getByLabelText('Oya Desktop'), { target: { value: 'b2' } });
  page.rerender(<PlaygroundTab {...props} />);
  expect(screen.getByText('Your selected desktop disconnected. Choose another desktop.')).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button', { name: 'Choose desktop' })[0]);
  expect(document.activeElement).toBe(screen.getByLabelText('Oya Desktop'));
});

it('keeps an active result within reach when refreshing desktops fails', async () => {
  vi.mocked(startShowcase).mockResolvedValue(running);
  const page = render(<PlaygroundTab {...props} />);
  await act(async () => submit());
  page.rerender(<PlaygroundTab {...props} loadError="offline" />);
  fireEvent.click(screen.getAllByRole('button', { name: 'View run' })[0]);
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Result' }));
  expect(startShowcase).toHaveBeenCalledOnce();
});

it('directs users without a credential to project selection or sign-in', () => {
  const page = render(
    <>
      <button id="project-switcher">Switch project</button>
      <PlaygroundTab {...props} apiKey="" />
    </>,
  );
  fireEvent.click(screen.getAllByRole('button', { name: 'Choose project' })[0]);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Switch project' }));
  fakes.token = null;
  page.rerender(<PlaygroundTab {...props} apiKey="" />);
  expect(screen.getAllByRole('link', { name: 'Sign in' })[0].getAttribute('href')).toBe('/login');
  expect(startShowcase).not.toHaveBeenCalled();
});

it('releases every connect action after a stalled response and retries only on request', async () => {
  vi.useFakeTimers();
  fakes.pair.mockImplementation((_key, _profile, _returnTo, signal: AbortSignal) => stalled(signal));
  render(<PlaygroundTab {...props} browsers={[]} />);
  fireEvent.click(screen.getAllByRole('button', { name: 'Connect to run live' })[1]);
  await act(async () => vi.advanceTimersByTimeAsync(RUN_REQUEST_TIMEOUT_MS));
  expect(fakes.toast).toHaveBeenCalledWith(expect.stringContaining('Try connecting again'), 'error');
  expect(fakes.pair).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getAllByRole('button', { name: 'Connect to run live' })[2]);
  expect(fakes.pair).toHaveBeenCalledTimes(2);
  expect(startShowcase).not.toHaveBeenCalled();
});
