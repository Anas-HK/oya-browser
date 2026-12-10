/**
 * The settings editor's state and actions: load, edit, save, and open the
 * desktop app for sign-in.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { errorMessage } from '@/lib/api-client';
import { useToast } from '../toast';
import { useDesktopPairing } from '../fleet/use-desktop-pairing';
import { saveConfig, type KeyConfig } from '../config';
import { withBusy } from './busy';
import { useDraft, type SettingsForm } from './use-draft';
import { useKeyConfig } from './use-key-config';
import { useModelChoice, type ModelChoice } from './use-model-choice';
import { withModelPair } from './model';

/** Saving is refused until something changed, a switched provider has a key, and a model is named. */
function blocked(form: SettingsForm, choice: ModelChoice) {
  return !form.dirty || choice.needsModelKey || !choice.model.trim();
}

/** Ignore feedback delivered after the user has left this project's settings. */
function useMounted() {
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  return active;
}

/** Keep all general settings fields on the same saved baseline. */
function useFields(apiKey: string, initialProvider?: string) {
  const load = useKeyConfig(apiKey);
  const form = useDraft(load.config, initialProvider);
  const choice = useModelChoice(load.config, form);
  const discard = () => clearDraft(form, choice, load.setError);
  return { load, form, choice, discard };
}

/** Restore both model choice and all edited fields. */
function clearDraft(form: SettingsForm, choice: ModelChoice, setError: (message: string) => void) {
  form.setDraft(() => ({}));
  choice.reset();
  setError('');
}

/** Accept only the masked server response once it confirms the write. */
function accept(fields: ReturnType<typeof useFields>, saved: KeyConfig, onSaved: () => void) {
  fields.load.setConfig(saved);
  fields.discard();
  onSaved();
}

/** Commit sanitized server values after the write, while retaining failed drafts. */
function useCommit(apiKey: string, fields: ReturnType<typeof useFields>, onSaved: () => void) {
  const active = useMounted();
  const toast = useToast();
  return async () => {
    const saved = await saveConfig(apiKey, withModelPair(fields.form.draft, fields.choice));
    if (!active.current) return;
    accept(fields, saved, onSaved);
    toast('Settings saved', 'success');
  };
}

/** Present a refusal alongside the fields that need attention. */
function submit(commit: () => Promise<void>, busy: (value: boolean) => void, error: (value: string) => void) {
  error('');
  return withBusy(busy, commit, (e) => error(errorMessage(e, 'Could not save settings.')));
}

/** Offer a single save while the draft is valid and the project is still open. */
function useSave(fields: ReturnType<typeof useFields>, commit: () => Promise<void>) {
  const { load, form, choice } = fields;
  const [saving, setSaving] = useState(false);
  const canSave = !!load.config && !blocked(form, choice) && !saving;
  const save = () => {
    if (canSave) void submit(commit, setSaving, load.setError);
  };
  return { saving, canSave, save };
}

/** Keep the same selected section after a save or discard. */
export function useSettingsEditor(apiKey: string, onSaved: () => void, initialProvider?: string) {
  const fields = useFields(apiKey, initialProvider);
  const commit = useCommit(apiKey, fields, onSaved);
  const saving = useSave(fields, commit);
  const { pairing, connectDesktop: openDesktop } = useDesktopPairing(apiKey);
  const { load, ...actions } = fields;
  return { ...load, ...actions, ...saving, pairing, openDesktop };
}

/** The editor as its parts see it. */
export type SettingsEditorState = ReturnType<typeof useSettingsEditor>;
