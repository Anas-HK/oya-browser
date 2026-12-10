/**
 * The settings page's footer: the unsaved-changes note, Discard changes and Save.
 */
'use client';

import { Check, Loader2 } from 'lucide-react';
import type { SettingsEditorState } from './use-settings-editor';

/** Status on the left, actions on the right. */
export default function EditorFooter({ editor }: { /** The editor state. */ editor: SettingsEditorState }) {
  const { saving, canSave, discard, save } = editor;
  return (
    <>
      <p className="mr-auto text-sm text-text-muted">Unsaved changes</p>
      <button className="btn-ghost" onClick={discard} disabled={saving}>
        Discard changes
      </button>
      <button className="btn-primary h-9 min-w-[100px]" onClick={save} disabled={!canSave}>
        {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
        Save
      </button>
    </>
  );
}
