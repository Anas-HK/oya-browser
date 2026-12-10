/** Cover editing, submission, output and browser recovery through the workspace controls. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import { useState, useSyncExternalStore } from 'react';
import Workspace from '@/components/dashboard/playground/sdk-workspace';
import { executeScript } from '@/components/dashboard/playground/execute-script';
import { EXAMPLES, useExamples } from '@/components/dashboard/playground/examples';
import { CloudSession } from '@/components/dashboard/playground/cloud-session';
vi.mock('@/lib/live-stream', () => ({ subscribeFrames: vi.fn(() => () => {}) }));
import { subscribeFrames } from '@/lib/live-stream';
import type { CodeEditorProps } from '@/components/ui/code-editor';

vi.mock('@/components/ui/code-editor', () => ({
  default: (p: CodeEditorProps) => (
    <textarea aria-label={p.label} value={p.value} onChange={(e) => p.onChange?.(e.target.value)} />
  ),
}));
vi.mock('@/components/dashboard/playground/execute-script', () => ({ executeScript: vi.fn() }));
/** Mount the same subscribed cloud snapshot used by dashboard navigation. */
function SdkWorkspace() {
  const examples = useExamples();
  const [owner] = useState(() => new CloudSession('fixture', 'project'));
  const state = useSyncExternalStore(owner.subscribe, () => owner.state);
  return <Workspace apiKey="project" cloud={{ owner, state }} examples={examples} />;
}

/** A fresh project browser is available immediately and its stop is confirmed. */
function serve() {
  vi.stubGlobal('fetch', async (url: RequestInfo | URL) =>
    String(url).endsWith('/stop')
      ? Response.json({ ok: true, sandboxRemoved: true })
      : Response.json({ id: 'cloud', provider: 'oya-cloud', status: 'ready' }),
  );
}

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

/** Edit only the task section of the full file shown in the editor. */
function editBody(editor: HTMLElement, source: string) {
  const input = editor as HTMLTextAreaElement;
  const prefix = input.value.split('// Editable code begins here.\n')[0] + '// Editable code begins here.\n';
  const suffix = '\n// End editable code.' + input.value.split('\n// End editable code.')[1];
  fireEvent.change(editor, { target: { value: prefix + source + suffix } });
}

it('uses just Play and keeps the submitted editor snapshot through shutdown', async () => {
  serve();
  const finish = Promise.withResolvers<void>();
  vi.mocked(executeScript).mockImplementation(async (_input, _signal, print) => {
    print('First line');
    await finish.promise;
  });
  render(<SdkWorkspace />);
  const editor = screen.getByRole('textbox', { name: 'JavaScript editor' });
  const source = "console.log('First line');";
  editBody(editor, source);
  const play = screen.getByRole('button', { name: 'Play' });
  play.focus();
  fireEvent.click(play);
  fireEvent.click(play);
  await vi.waitFor(() => expect(executeScript).toHaveBeenCalledTimes(1));
  editBody(editor, 'console.log("later");');
  expect(vi.mocked(executeScript).mock.calls[0][0]).toEqual({ source, key: 'project', id: 'cloud' });
  expect(screen.queryByRole('button', { name: /end session|^run$|start cloud browser/i })).toBeNull();
  await act(async () => finish.resolve());
  const output = within(screen.getByRole('region', { name: 'Output' }));
  expect(await output.findByText('Browser closed.')).toBeTruthy();
  expect(output.getByText('First line')).toBeTruthy();
  expect(document.activeElement).toBe(play);
});

it('automatically opens Output on phones and retains editor selection when playing from Code', async () => {
  serve();
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(343);
  const finish = Promise.withResolvers<void>();
  const release = vi.fn();
  vi.mocked(subscribeFrames).mockReturnValue(release);
  vi.mocked(executeScript).mockImplementation(async (_input, _signal, print) => {
    print('ok');
    await finish.promise;
  });
  render(<SdkWorkspace />);
  fireEvent.click(screen.getByRole('radio', { name: 'Code' }));
  const editor = screen.getByRole('textbox') as HTMLTextAreaElement;
  editor.setSelectionRange(3, 5);
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  await vi.waitFor(() => expect(subscribeFrames).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('radio', { name: 'Code' }));
  expect(release).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('radio', { name: 'Live view' }));
  expect(subscribeFrames).toHaveBeenCalledTimes(2);
  await act(async () => finish.resolve());
  expect(await within(screen.getByRole('region', { name: 'Output' })).findByText('ok')).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: 'Code' }));
  expect(screen.getByRole('textbox')).toBe(editor);
  expect([editor.selectionStart, editor.selectionEnd]).toEqual([3, 5]);
});

it.each(EXAMPLES)('copies every character displayed in the edited %s file', async (name) => {
  const writeText = vi.fn();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<SdkWorkspace />);
  fireEvent.click(screen.getByRole('tab', { name }));
  const editor = screen.getByRole('textbox') as HTMLTextAreaElement;
  const draft = "  // preserve whitespace and quotes\n  console.log( 'edited' );  ";
  editBody(editor, draft);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy example' })));
  expect(editor.value).toContain(draft);
  expect(writeText).toHaveBeenCalledWith(editor.value);
  fireEvent.click(screen.getByRole('tab', { name: name === 'CDP' ? 'Playbook' : 'CDP' }));
  fireEvent.click(screen.getByRole('tab', { name }));
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(editor.value);
});

it('keeps unsupported code visible while withholding the runnable export and instructions', async () => {
  const writeText = vi.fn().mockRejectedValue(new Error('Denied'));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<SdkWorkspace />);
  editBody(screen.getByRole('textbox'), 'console.log(process.env.OYA_API_KEY);');
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy example' })));
  expect(writeText).not.toHaveBeenCalled();
  expect(screen.queryByText('Run locally')).toBeNull();
  expect(screen.getByText(/Line 5,/)).toBeTruthy();
});
