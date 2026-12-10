/**
 * Unit tests for the settings page: it loads the key's settings, saves only
 * what changed, guards a provider switch, and reports failures in place.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/components/auth-provider', () => ({ useAuth: () => ({ token: null, user: null }) }));

vi.mock('@/lib/api-client', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/api-client')>()),
  api: vi.fn(),
}));

import { api } from '@/lib/api-client';
import SettingsPage from '@/components/dashboard/settings-page';
import { ToastProvider } from '@/components/dashboard/toast';
import { LLM_CATALOG } from '../../support/llm-catalog';

const apiMock = vi.mocked(api);

/** Settings as GET /config returns them. */
const CONFIG = {
  llm_provider: 'openai',
  openai_api_key: 'sk-…abcd',
  openai_base_url: '',
  chat_model: 'gpt-4o-mini',
  browser_provider: 'steel',
  captcha_solver: '',
  captcha_api_key: '',
  inherited: false,
  effective: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', hasLlmKey: true },
  providers: [{ id: 'steel', label: 'Steel', needs: ['steel_api_key'], configured: true }],
  llm_catalog: LLM_CATALOG,
};

/** Opens a settings section and tracks confirmed saves. */
function setup(initialSection?: 'model' | 'browsers' | 'verification') {
  const onSaved = vi.fn();
  render(
    <ToastProvider>
      <SettingsPage onSaved={onSaved} apiKey="k" initialSection={initialSection} />
    </ToastProvider>,
  );
  return onSaved;
}

/** The footer's Save button. */
const saveButton = () => screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;

describe('SettingsPage', () => {
  beforeEach(() => {
    apiMock.mockResolvedValue(CONFIG);
  });
  afterEach(cleanup);

  it('opens as a project page with a heading and no modal', async () => {
    setup();
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens on the requested section with the saved values', async () => {
    setup('browsers');
    expect(await screen.findByText('Browser provider')).toBeTruthy();
    expect((screen.getByLabelText('Default provider') as HTMLSelectElement).value).toBe('steel');
    expect(screen.getByLabelText('Steel API key')).toBeTruthy();
  });

  it('shows a load failure with Retry, and retries', async () => {
    apiMock.mockRejectedValueOnce(new Error('Server down'));
    setup();
    expect((await screen.findByRole('alert')).textContent).toContain('Server down');
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByLabelText('AI provider')).toBeTruthy();
  });

  it('saves only what changed, then confirms and keeps the same section open', async () => {
    const onSaved = setup('verification');
    await userEvent.selectOptions(await screen.findByLabelText('CAPTCHA solver'), 'capsolver');
    await userEvent.click(saveButton());
    expect(apiMock).toHaveBeenLastCalledWith('/config', {
      key: 'k',
      method: 'POST',
      body: { captcha_solver: 'capsolver' },
    });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(screen.getByLabelText('CAPTCHA solver')).toBeTruthy();
  });

  it('is clean again once a field is set back to its saved value', async () => {
    setup('verification');
    const solver = await screen.findByLabelText('CAPTCHA solver');
    await userEvent.selectOptions(solver, 'capsolver');
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    await userEvent.selectOptions(solver, '');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('asks for a key before a provider switch can be saved', async () => {
    setup();
    await userEvent.selectOptions(await screen.findByLabelText('AI provider'), 'anthropic');
    expect(screen.getByText('Enter a key for Claude to switch providers.')).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
    await userEvent.type(screen.getByLabelText('Provider API key'), 'sk-ant');
    await userEvent.click(saveButton());
    const body = {
      llm_provider: 'anthropic',
      chat_model: 'claude-opus-5',
      openai_base_url: '',
      openai_api_key: 'sk-ant',
    };
    expect(apiMock).toHaveBeenLastCalledWith('/config', { key: 'k', method: 'POST', body });
  });

  it('offers Sign in with ChatGPT instead of a key field for the ChatGPT plan, and opens its sign-in', async () => {
    const chatgpt = {
      id: 'chatgpt',
      label: 'ChatGPT plan',
      hint: '',
      keysUrl: '',
      base: '',
      model: 'gpt-6.1-sol',
      models: [],
      signIn: true,
    };
    apiMock.mockImplementation(async (path: string) =>
      path === '/config/chatgpt/login'
        ? { url: 'https://auth.openai.com/x' }
        : { ...CONFIG, llm_catalog: [...LLM_CATALOG, chatgpt] },
    );
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    setup();
    await userEvent.selectOptions(await screen.findByLabelText('AI provider'), 'chatgpt');
    expect(screen.queryByLabelText('Provider API key')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in with ChatGPT' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://auth.openai.com/x', '_blank', 'noopener'));
    expect(apiMock).toHaveBeenCalledWith('/config/chatgpt/login', expect.objectContaining({ method: 'POST' }));
    open.mockRestore();
  });

  it('keeps the page open with the reason when saving fails', async () => {
    const onSaved = setup('verification');
    await userEvent.selectOptions(await screen.findByLabelText('CAPTCHA solver'), 'capsolver');
    apiMock.mockRejectedValueOnce(new Error('Invalid solver'));
    await userEvent.click(saveButton());
    expect((await screen.findByRole('alert')).textContent).toBe('Invalid solver');
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('preserves a draft across sections and discards it without leaving the page', async () => {
    setup('verification');
    await userEvent.selectOptions(await screen.findByLabelText('CAPTCHA solver'), 'capsolver');
    await userEvent.click(screen.getByRole('tab', { name: 'AI model' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Verification' }));
    expect((screen.getByLabelText('CAPTCHA solver') as HTMLSelectElement).value).toBe('capsolver');
    await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect((screen.getByLabelText('CAPTCHA solver') as HTMLSelectElement).value).toBe('');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  it('shows a saved provider that has dropped out of the catalog', async () => {
    apiMock.mockResolvedValueOnce({ ...CONFIG, llm_provider: 'legacy-cloud' });
    setup();
    const provider = (await screen.findByLabelText('AI provider')) as HTMLSelectElement;
    expect(provider.selectedOptions[0].textContent).toBe('legacy-cloud');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('moves between sections with the arrow keys', async () => {
    setup();
    await screen.findByLabelText('AI provider');
    screen.getByRole('tab', { name: 'AI model' }).focus();
    expect(screen.getByRole('tablist').getAttribute('aria-orientation')).toBe('horizontal');
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Browsers' }).getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Browsers' }));
    await userEvent.keyboard('{End}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'API key' }));
    await userEvent.keyboard('{Home}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'AI model' }));
  });
});

it('drops project A credentials and late save feedback when the shell switches projects', async () => {
  const savedA = vi.fn(),
    savedB = vi.fn();
  let finish!: (result: typeof CONFIG) => void;
  apiMock.mockImplementation(async (_url, options) =>
    options.method === 'POST'
      ? new Promise<typeof CONFIG>((done) => {
          finish = done;
        })
      : CONFIG,
  );
  const view = render(
    <ToastProvider>
      <SettingsPage key="a" apiKey="a" onSaved={savedA} />
    </ToastProvider>,
  );
  await userEvent.type(await screen.findByLabelText('Provider API key'), 'fixture-secret');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  view.rerender(
    <ToastProvider>
      <SettingsPage key="b" apiKey="b" onSaved={savedB} />
    </ToastProvider>,
  );
  expect(((await screen.findByLabelText('Provider API key')) as HTMLInputElement).value).toBe('');
  await act(async () => finish(CONFIG));
  expect(savedA).not.toHaveBeenCalled();
  expect(savedB).not.toHaveBeenCalled();
});

it.each([
  ['alerts', 'Connect Slack', '/slack/install?json=1'],
  ['browsers', 'Open desktop', '/pairing'],
] as const)('cancels a pending %s handoff when switching projects', async (section, label, path) => {
  let finish!: (value: object) => void;
  let signal: AbortSignal | undefined;
  apiMock.mockImplementation(async (url, opts) => {
    if (url === path) {
      signal = opts.signal;
      return new Promise<object>((resolve) => {
        finish = resolve;
      });
    }
    if (url === '/slack') return { connected: false, oauthAvailable: true };
    return {
      ...CONFIG,
      browser_provider: 'oya-cloud',
      providers: [{ id: 'oya-cloud', label: 'Oya cloud', configured: true, needs: [] }],
    };
  });
  const page = (key: string) => (
    <ToastProvider>
      <SettingsPage key={key} apiKey={key} onSaved={vi.fn()} initialSection={section} />
    </ToastProvider>
  );
  const view = render(page('first'));
  await userEvent.click(await screen.findByRole('button', { name: label }));
  view.rerender(page('second'));
  expect(signal?.aborted).toBe(true);
  const before = location.href;
  await act(async () => finish({ code: 'temporary-fixture', url: '#stale-handoff' }));
  expect(location.href).toBe(before);
});
