/** Verify the real CodeMirror editor and real SDK transport meet through the Playground navigation entry. */
import { EditorView } from '@codemirror/view';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import PlaygroundTab from '@/components/dashboard/playground-tab';
vi.mock('@/lib/live-stream', () => ({ subscribeFrames: () => () => {} }));
import type { BrowserRow } from '@/components/dashboard/types';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('runs the actual edited document against the selected SDK browser and prints its result on the output side', async () => {
  const bounds = { configurable: true, value: () => [] };
  Object.defineProperty(Range.prototype, 'getClientRects', bounds);
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { ...bounds, value: () => new DOMRect() });
  try {
    const fetcher = vi.fn(async (_url, init) => {
      if (String(_url).endsWith('/api/browsers/start')) {
        expect(JSON.parse(init.body).provider).toBe('oya-cloud');
        return Response.json({ id: 'cloud1', provider: 'oya-cloud', status: 'ready' });
      }
      expect(String(_url)).toContain('cloud1');
      if (String(_url).endsWith('/stop')) return Response.json({ ok: true, sandboxRemoved: true });
      const action = JSON.parse(init?.body || '{}').action;
      if (!action) return Response.json({ id: 'cloud1' });
      expect(action).toBe('list_tabs');
      return Response.json({
        ok: true,
        data: { tabs: [{ id: 't1', url: 'https://example.test/', title: 'Example' }] },
      });
    });
    vi.stubGlobal('fetch', fetcher);
    const browser = { id: 'b1', name: 'Connected', health: 'ok' } as BrowserRow;
    const props = {
      browsers: [browser],
      loaded: true,
      apiKey: 'test-key',
      projectId: 'flow-project',
      loadError: null,
      onRetry: vi.fn(),
      onStart: vi.fn(),
    };
    const page = render(<PlaygroundTab tab="playground" {...props} />);
    const editor = EditorView.findFromDOM(await screen.findByRole('textbox', { name: 'JavaScript editor' }))!;
    const source = 'const tabs = await browser.tabs();\nconsole.log(tabs);';
    const original = editor.state.doc.toString();
    const from = original.indexOf('const url');
    const to = original.indexOf('\n// End editable code.');
    act(() => editor.dispatch({ changes: { from: 0, to: 3, insert: 'invalid' } }));
    expect(editor.state.doc.toString()).toBe(original);
    act(() => editor.dispatch({ changes: { from, to, insert: source } }));
    const file = editor.state.doc.toString();
    fireEvent.click(await screen.findByRole('button', { name: 'Play' }));
    const output = within(screen.getByRole('region', { name: 'Output' }));
    expect(await output.findByText('Browser closed.')).toBeTruthy();
    expect(output.getByText(/https:\/\/example\.test/).textContent).toContain('"title":"Example"');
    expect(fetcher).toHaveBeenCalledTimes(4);
    page.rerender(<PlaygroundTab tab="browsers" {...props} />);
    page.rerender(<PlaygroundTab tab="playground" {...props} />);
    const restored = EditorView.findFromDOM(await screen.findByRole('textbox', { name: 'JavaScript editor' }));
    expect(restored?.state.doc.toString()).toBe(file);
  } finally {
    Reflect.deleteProperty(Range.prototype, 'getClientRects');
    Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
  }
});
