/** Display and copy the very same SDK file while keeping its task body editable. */
import { useMemo, useRef, useState } from 'react';
import { Copy, FileCode2 } from 'lucide-react';
import { EditorView } from '@codemirror/view';
import CodeEditor from '@/components/ui/code-editor';
import { apiOrigin } from '@/lib/api';
import { compileScript } from './script';
import { BODY_OFFSET, exampleFile } from './standalone';

/** Only locally runnable, validated tasks can be exported with SDK credentials. */
function validation(source: string) {
  try {
    compileScript(source);
    return '';
  } catch (error) {
    return String(error instanceof Error ? error.message : error).replace(
      /^Line (\d+),/,
      (_, n) => 'Line ' + (Number(n) + BODY_OFFSET) + ',',
    );
  }
}

/** Focus the task or select the whole file for a manual copy. */
function focusFile(host: HTMLElement | null, anchor: number, selectAll = false) {
  const element = host?.querySelector('.cm-content');
  const view = element && EditorView.findFromDOM(element as HTMLElement);
  if (!view) return;
  view.dispatch({ selection: { anchor, head: selectAll ? view.state.doc.length : anchor }, scrollIntoView: true });
  view.focus();
}

/** On clipboard denial, select the existing file for copying with the keyboard. */
function useCopy(text: string, error: string, host: React.RefObject<HTMLDivElement | null>) {
  const [receipt, report] = useState({ text: '', message: '' });
  const copy = async () => {
    if (error) return report({ text, message: error });
    try {
      await navigator.clipboard.writeText(text);
      report({ text, message: 'Copied example.mjs' });
    } catch {
      focusFile(host.current, 0, true);
      report({ text, message: 'Select the file and use your device’s copy command.' });
    }
  };
  return { copy, message: receipt.text === text ? receipt.message : '' };
}

/** Installation steps belong outside the file the user will run. */
function RunLocally() {
  return (
    <details>
      <summary>Run locally</summary>
      <p>
        Install <code>npm install @oya-ai/browser</code> and set <code>OYA_API_KEY</code> to your project API key. Save
        the file as <code>example.mjs</code> and run <code>node example.mjs</code> with Node.js 22 or newer.
      </p>
    </details>
  );
}

/** Editor, selection and clipboard all use a single document snapshot. */
export default function CopyExample({
  source,
  edit,
}: {
  /** The active task, including comments and whitespace. */ source: string;
  /** Keep the active section in this project's draft. */ edit: (body: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const file = useMemo(() => exampleFile(source, apiOrigin()), [source]);
  const error = useMemo(() => validation(source), [source]);
  const { copy, message } = useCopy(file.text, error, host);
  return (
    <>
      <header className="sdk-bar sdk-filebar">
        <h2 id="sdk-code-heading">
          <FileCode2 aria-hidden="true" />
          example.mjs
        </h2>
        <button type="button" className="sdk-tool" onClick={copy}>
          <Copy aria-hidden="true" />
          Copy example
        </button>
      </header>
      <p id="sdk-context">
        <button type="button" className="sdk-jump" onClick={() => focusFile(host.current, file.range.from)}>
          Editable code
        </button>{' '}
        · Edit the marked lines. Setup and cleanup are read-only.
      </p>
      <div className="sdk-editor" ref={host}>
        <CodeEditor
          label="JavaScript editor"
          describedBy="sdk-context"
          language="javascript"
          value={file.text}
          editableRange={file.range}
          onChange={(text) => edit(text.slice(file.range.from, text.length - file.range.tail))}
        />
      </div>
      <span className="sdk-receipt" aria-live="polite">
        {message}
      </span>
      {!error && <RunLocally />}
    </>
  );
}
