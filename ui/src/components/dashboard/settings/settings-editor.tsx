/** Project settings use the same dashboard shell as browsers, assistants and workflows. */
'use client';
import { useState } from 'react';
import PageHeading from '../page-heading';
import { SECTIONS, type Section } from './constants';
import EditorFooter from './editor-footer';
import { ErrorNote, Loading } from './heading';
import { PANELS } from './panels';
import SectionTabs from './section-tabs';
import { useSettingsEditor, type SettingsEditorState } from './use-settings-editor';

/** Settings entry context stays scoped to the current project. */
export interface SettingsProps {
  /** Credential in effect. */ apiKey: string;
  /** Project whose API key may be revealed. */ projectId?: string | null;
  /** Refresh the shell after a confirmed write. */ onSaved: () => void;
  /** Return to project setup. */ onRerunSetup?: () => void;
  /** The requested section. */ initialSection?: Section;
  /** Provider previewed by the assistant builder. */ initialProvider?: string;
  /** Where the user was when opening settings for a specific task. */ back?: {
    /** Visible destination. */ label: string;
    /** Resume task. */ go: () => void;
  };
}

/** Keep independent integration drafts while switching sections. Secret key reveals close on navigation. */
function panels(section: Section, visited: Section[], editor: SettingsEditorState, props: SettingsProps) {
  if (!editor.config) return null;
  const args = { editor, config: editor.config, apiKey: props.apiKey, projectId: props.projectId ?? null };
  return SECTIONS.filter(
    ({ id }) => id === section || (['alerts', 'webhooks'].includes(id) && visited.includes(id)),
  ).map(({ id }) => (
    <div
      key={id}
      hidden={id !== section}
      role="tabpanel"
      id={'settings-panel-' + id}
      aria-labelledby={'settings-tab-' + id}
      className="min-w-0"
    >
      <fieldset disabled={editor.saving} className="min-w-0">
        {PANELS[id](args)}
      </fieldset>
    </div>
  ));
}

/** Use an inline alert with a retry for the first load and preserve a failed save's fields. */
function Failure({ editor }: { /** Project editor. */ editor: SettingsEditorState }) {
  return (
    editor.error && (
      <ErrorNote>
        {editor.error}
        {!editor.config && (
          <button className="ml-3 underline" onClick={editor.retry}>
            Retry
          </button>
        )}
      </ErrorNote>
    )
  );
}

/** Native page navigation surrounds the same provider, integration and credential controls. */
export default function SettingsEditor(props: SettingsProps) {
  const [section, setSection] = useState<Section>(props.initialSection || 'model');
  const [visited, visit] = useState<Section[]>([section]);
  const select = (id: Section) => {
    setSection(id);
    visit((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };
  const editor = useSettingsEditor(props.apiKey, props.onSaved, props.initialProvider);
  return (
    <section className="project-frame settings-page" aria-label="Project settings">
      <PageHeading title="Settings">
        {props.back && (
          <button className="btn-ghost" onClick={props.back.go}>
            {props.back.label}
          </button>
        )}
        {props.onRerunSetup && (
          <button type="button" className="settings-rerun" disabled={editor.saving} onClick={props.onRerunSetup}>
            Run setup again
          </button>
        )}
      </PageHeading>
      <SectionTabs section={section} onSelect={select} />
      <div className="settings-fields">
        {props.initialProvider && section === 'model' && (
          <p className="settings-notice">
            Changing providers updates the project default. Assistants with pinned models may also need an update.
          </p>
        )}
        {!editor.config && (editor.error ? <Failure editor={editor} /> : <Loading>Loading settings…</Loading>)}
        {panels(section, visited, editor, props)}
        {editor.config && <Failure editor={editor} />}
        {editor.form.dirty && (
          <footer className="settings-actions">
            <EditorFooter editor={editor} />
          </footer>
        )}
      </div>
    </section>
  );
}
