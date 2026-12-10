/**
 * The webhook panel's state and actions. It saves itself, like the Slack
 * panel, the endpoint is live the moment it is saved.
 */
import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '@/lib/api-client';
import { useToast } from '../toast';
import { withBusy } from './busy';
import type { SavedHook, TestResult, WebhookConfig } from './webhook-types';

/** Refresh the saved baseline independently from locally edited fields. */
function useSavedWebhook(apiKey: string) {
  const [config, setConfig] = useState<WebhookConfig | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(
    () => api<WebhookConfig>('/control/webhook', { key: apiKey }).then(setConfig, (err) => setError(errorMessage(err))),
    [apiKey],
  );
  useEffect(() => void load(), [load]);
  return { config, error, setError, load };
}

/** Successful writes return the editable fields to their saved baseline. */
function resetDraft(url: (value: null) => void, types: (value: null) => void) {
  url(null);
  types(null);
}

/** A new response never overwrites a field the user is still editing. */
function useWebhookData(apiKey: string) {
  const data = useSavedWebhook(apiKey);
  const [urlDraft, setUrl] = useState<string | null>(null);
  const [typesDraft, setTypes] = useState<string[] | null>(null);
  const url = urlDraft ?? data.config?.hook?.url ?? '';
  const types = typesDraft ?? data.config?.hook?.types ?? [];
  const reset = () => resetDraft(setUrl, setTypes);
  return { ...data, url, setUrl, types, setTypes, reset };
}

/** What the actions work with. */
type ActionContext = ReturnType<typeof useWebhookData> & {
  /** The key. */
  apiKey: string;
  /** Confirmation toasts. */
  toast: ReturnType<typeof useToast>;
  /** Shows a freshly minted signing secret. */
  setSecret: (secret: string) => void;
};

/** Saves the endpoint (rolling its secret when asked) and reloads. */
async function applySave(roll: boolean, ctx: ActionContext) {
  const body = { url: ctx.url.trim(), types: ctx.types, roll };
  const saved = await api<SavedHook>('/control/webhook', { key: ctx.apiKey, method: 'PUT', body });
  if (saved.secret) ctx.setSecret(saved.secret);
  ctx.reset();
  ctx.toast(roll ? 'Signing secret rotated' : 'Webhook saved', 'success');
  await ctx.load();
}

/** Disables the endpoint, hides any shown secret, and reloads. */
async function applyDisable(ctx: ActionContext) {
  await api('/control/webhook', { key: ctx.apiKey, method: 'DELETE' });
  ctx.setSecret('');
  ctx.reset();
  ctx.toast('Webhook disabled', 'success');
  await ctx.load();
}

/** Sends a signed webhook.test event to the saved endpoint now; a miss shows why, as the panel's error. */
async function applyTest(ctx: ActionContext) {
  const r = await api<TestResult>('/control/webhook/test', { key: ctx.apiKey, method: 'POST' });
  if (r.delivered) ctx.toast('Test event delivered: your endpoint answered 2xx', 'success');
  else ctx.setError(`Test event not delivered: ${r.error ?? 'your endpoint did not answer 2xx'}.`);
}

/** Queues one delivery again. Not a busy action: the rest of the panel stays usable. */
async function replay(id: string, ctx: ActionContext) {
  try {
    await api(`/control/deliveries/${encodeURIComponent(id)}/replay`, { key: ctx.apiKey, method: 'POST' });
    ctx.toast('Delivery queued', 'success');
    await ctx.load();
  } catch (err) {
    ctx.setError(errorMessage(err));
  }
}

/** Save, disable, test and replay, bound to the panel. */
function webhookActions(ctx: ActionContext, setBusy: (busy: boolean) => void) {
  const onError = (err: unknown) => ctx.setError(errorMessage(err));
  const run = (task: () => Promise<void>) => (ctx.setError(''), withBusy(setBusy, task, onError));
  return {
    save: (roll = false) => run(() => applySave(roll, ctx)),
    disable: () => run(() => applyDisable(ctx)),
    test: () => run(() => applyTest(ctx)),
    replay: (id: string) => replay(id, ctx),
  };
}

/** Adds an event type, or removes it when already chosen. */
export function toggled(types: string[], type: string): string[] {
  return types.includes(type) ? types.filter((x) => x !== type) : [...types, type];
}

/** Everything the webhook panel renders from. */
export function useWebhook(apiKey: string) {
  const data = useWebhookData(apiKey);
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const toggle = (type: string) => data.setTypes(toggled(data.types, type));
  return { ...data, secret, busy, toggle, ...webhookActions({ ...data, apiKey, toast, setSecret }, setBusy) };
}

/** The webhook panel's state. */
export type WebhookState = ReturnType<typeof useWebhook>;
