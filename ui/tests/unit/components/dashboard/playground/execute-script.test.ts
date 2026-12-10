/** Exercise submitted source with the installed SDK and a hermetic project transport. */
import { afterEach, expect, it, vi } from 'vitest';
import { executeScript } from '@/components/dashboard/playground/execute-script';
import { OUTPUT_CHARS, STARTER } from '@/components/dashboard/playground/constants';

afterEach(() => vi.unstubAllGlobals());

/** Respond as one selected browser with a different tab active during navigation. */
function transport(title = 'SDK docs', tabId: number | string = 'opened') {
  let address = '';
  const fetcher = vi.fn(async (_url, init) => {
    const { action, params } = JSON.parse(init.body || '{}');
    if (!action) return Response.json({ id: 'browser', provider: 'oya-desktop' });
    if (action === 'open_tab') {
      address = params.url;
      return Response.json({ ok: true, data: { tab_id: tabId } });
    }
    expect(action).toBe('list_tabs');
    const tabs = [
      { id: 'other', url: 'https://other.test/', title: 'Wrong tab', active: true },
      { id: tabId, url: address, title },
    ];
    return Response.json({ ok: true, data: { tabs } });
  });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

/** Each click has its own cancellation signal and a fresh output buffer. */
const run = (source: string, print = vi.fn(), signal = new AbortController().signal) =>
  executeScript({ source, key: 'project-credential', id: 'browser' }, signal, print);

it.each(['opened', 7])('runs the starter with tab id %s and prints the correct title', async (id) => {
  const fetcher = transport('SDK docs', id);
  const print = vi.fn();
  await run(STARTER, print);
  expect(print).toHaveBeenLastCalledWith('SDK docs\n');
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it('executes the edited destination and prints the requested values in order', async () => {
  transport();
  const print = vi.fn();
  const edited = STARTER.replace('https://oyabrowser.com/docs', 'https://edited.test/').replace(
    'tab.title);',
    "tab.title, tab.url);\nconsole.log('Done');",
  );
  await run(edited, print);
  expect(print).toHaveBeenLastCalledWith('SDK docs https://edited.test/\nDone\n');
});

it.each(['const invalid = ;', 'browser.stop()', 'console.log(window)', 'while (true) {}'])(
  'rejects %s before any browser call',
  async (line) => {
    const fetcher = transport();
    await expect(run('await browser.openTab("https://example.test");\n' + line)).rejects.toThrow(/Line 2, column/);
    expect(fetcher).not.toHaveBeenCalled();
  },
);

it('keeps output before an SDK error and identifies its source location', async () => {
  const fetcher = transport();
  const print = vi.fn();
  await expect(run("console.log('Starting');\nawait browser.openTab('file:///private');", print)).rejects.toThrow(
    /Line 2.*HTTP/,
  );
  expect(print).toHaveBeenCalledWith('Starting\n');
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('can finish without output and explicitly truncates oversized tab output', async () => {
  transport('x'.repeat(OUTPUT_CHARS + 1));
  const print = vi.fn();
  await run('const tab = await browser.tabs();', print);
  expect(print).not.toHaveBeenCalled();
  await run('const tabs = await browser.tabs(); console.log(tabs);', print);
  expect(print.mock.lastCall?.[0]).toMatch(/\[Output truncated\]$/);
});

it('does not send a request after cancellation', async () => {
  const fetcher = transport();
  await expect(run(STARTER, vi.fn(), AbortSignal.abort())).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
});
