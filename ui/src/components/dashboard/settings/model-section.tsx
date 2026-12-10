/**
 * The "AI model" panel: provider, model, API key, and an advanced base URL.
 */
'use client';

import { useState } from 'react';
import { useProjectSignal } from './use-project-signal';
import { errorMessage } from '@/lib/api-client';
import { llmCatalog, startChatgptSignIn, type KeyConfig } from '../config';
import { CUSTOM_MODEL, SAVED_PLACEHOLDER } from './constants';
import { Row, Secret, Select } from './fields';
import type { SettingsForm } from './use-draft';
import type { ModelChoice } from './use-model-choice';

/** What the model panel edits. */
interface Props {
  /** Project credential used for account sign-in. */ apiKey: string;
  /** The saved settings. */
  config: KeyConfig;
  /** The draft. */
  form: SettingsForm;
  /** Provider and model state. */
  choice: ModelChoice;
}

/** Keep the saved provider visible even if the server no longer lists it. */
function ProviderPicker({ config, choice }: Pick<Props, 'config' | 'choice'>) {
  const providers = llmCatalog(config);
  return (
    <Row id="settings-provider" label="AI provider">
      <Select id="settings-provider" value={choice.provider} onChange={choice.chooseProvider}>
        {!providers.some(({ id }) => id === choice.provider) && (
          <option value={choice.provider}>{choice.provider}</option>
        )}
        {providers.map(({ id, label }) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </Select>
    </Row>
  );
}

/** The model select, with a free-text id when "Custom model…" is chosen. */
function ModelPicker({ form, choice }: Pick<Props, 'form' | 'choice'>) {
  return (
    <Row id="settings-model" label="Model">
      <Select id="settings-model" value={choice.custom ? CUSTOM_MODEL : choice.model} onChange={choice.pickModel}>
        {choice.models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
        <option value={CUSTOM_MODEL}>Custom model…</option>
      </Select>
      {choice.custom && (
        <input
          aria-label="Custom model ID"
          className="settings-input mt-2 font-mono text-[12px]"
          value={choice.model}
          placeholder="Enter a model ID"
          onChange={(e) => form.set('chat_model', e.target.value)}
        />
      )}
    </Row>
  );
}

/** Opens Sign in with ChatGPT in a new tab; the server finishes it and saves the provider itself. */
function useChatgptSignIn(apiKey: string) {
  const [error, setError] = useState('');
  const getSignal = useProjectSignal(apiKey);
  const start = async () => {
    const signal = getSignal();
    try {
      const { url } = await startChatgptSignIn(apiKey, signal);
      if (!signal.aborted) window.open(url, '_blank', 'noopener');
    } catch (e) {
      if (!signal.aborted) setError(errorMessage(e, 'Could not start sign-in'));
    }
  };
  return { error, start };
}

/** In place of the key for a provider signed in to: the sign-in button, and why it failed. */
function SignInKey({ apiKey }: Pick<Props, 'apiKey'>) {
  const { error, start } = useChatgptSignIn(apiKey);
  return (
    <Row
      label="Account"
      hint="Runs on your ChatGPT Plus or Pro plan, no API key. Sign in on the computer running this server, then reload."
    >
      <button type="button" className="btn-ghost" onClick={() => void start()}>
        Sign in with ChatGPT
      </button>
      {error && (
        <p role="alert" className="mt-2 text-[12px] leading-5 text-yellow">
          {error}
        </p>
      )}
    </Row>
  );
}

/** The API key for the chosen provider. A switched provider needs a new one. */
function ModelKey({ config, form, choice, apiKey }: Props) {
  const preset = llmCatalog(config).find((p) => p.id === choice.provider);
  if (preset?.signIn) return <SignInKey apiKey={apiKey} />;
  const kept = !choice.providerChanged && config.openai_api_key;
  return (
    <Row
      id="settings-model-key"
      label="Provider API key"
      hint={config.inherited && !choice.providerChanged ? 'Using the server’s shared key.' : undefined}
    >
      <Secret
        id="settings-model-key"
        value={form.draft.openai_api_key ?? ''}
        onChange={(v) => form.set('openai_api_key', v)}
        placeholder={kept ? SAVED_PLACEHOLDER : preset?.hint || 'Enter your API key'}
      />
      {choice.needsModelKey && (
        <p className="mt-2 text-[12px] leading-5 text-yellow">Enter a key for {preset?.label} to switch providers.</p>
      )}
    </Row>
  );
}

/** A compatible gateway's base URL, folded away. */
function AdvancedConnection({ form }: { /** The draft. */ form: SettingsForm }) {
  return (
    <details className="mt-6 border-t border-border pt-4">
      <summary className="cursor-pointer text-[12px] font-medium text-text-muted hover:text-text">
        Advanced connection
      </summary>
      <div className="mt-4">
        <Row id="settings-base-url" label="API base URL" hint="For a compatible gateway.">
          <input
            id="settings-base-url"
            className="settings-input font-mono text-[12px]"
            type="url"
            value={form.value('openai_base_url')}
            onChange={(e) => form.set('openai_base_url', e.target.value)}
            placeholder="Use provider default"
          />
          <p className="mt-2 text-[11.5px] leading-5 text-text-muted">A custom endpoint requires your own API key.</p>
        </Row>
      </div>
    </details>
  );
}

/** The panel. */
export default function ModelSection(props: Props) {
  return (
    <>
      <div className="space-y-5">
        <ProviderPicker config={props.config} choice={props.choice} />
        <ModelPicker form={props.form} choice={props.choice} />
        <ModelKey {...props} />
      </div>
      <AdvancedConnection form={props.form} />
    </>
  );
}
