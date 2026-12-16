/** Shared Slack copy. Each input is one field, so only the formatter can create a new row. */
import type { EventName, SignupMethod } from './catalog.ts';

/** Operational headlines and the original short business alert labels. */
export const HEADLINES = {
  account_signed_up: '🎉 New signup:',
  agent_signed_up: '🤖 Agent signed up for:',
  agent_key_claimed: '🤝 Agent key claimed by:',
  agent_cloud_refused: 'Agent cloud access declined',
  api_key_created: '🔑 API key created:',
  payment_received: '💰 Payment received:',
  payment_failed: '⚠️ Payment failed:',
  browser_started: 'First browser started',
  browser_stopped: 'Browser stopped',
  playbook_saved: 'Playbook saved',
  playbook_replayed: 'Playbook replayed',
  cdp_attached: 'CDP client connected',
  desktop_connected: 'First desktop connection',
  desktop_updated: 'Desktop updated',
  download_served: 'Desktop installer downloaded',
  persona_created: 'Persona created',
  server_error: 'Server error',
  install_pinged: 'Cloud limit exceeded',
  run_failed: 'Run failed',
} satisfies Partial<Record<EventName, string>>;

/** Normalize only fields. The webhook transport owns Slack escaping and the final length limit. */
function clean(value: string | number | boolean | undefined) {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return /^unknown$/i.test(text) ? '' : text;
}

/** Leave no dangling label when a version, client or other optional value is absent. */
export function field(label: string, value: Parameters<typeof clean>[0]) {
  const text = clean(value);
  return text ? label + text : '';
}

/** Empty values should leave neither a blank row nor a stray separator. */
export const row = (...values: string[]) => values.map(clean).filter(Boolean).join(' · ');

/** Preserve the method code shown in the original signup cards. */
const METHODS = new Set<SignupMethod>(['google', 'github', 'email']);

/** Suppress unexpected values instead of echoing arbitrary text into Slack. */
export const method = (name: SignupMethod) => (METHODS.has(name) ? name : '');

/** Use the platform names familiar to people downloading or running the desktop. */
const SYSTEMS: Record<string, string> = {
  MacIntel: 'macOS',
  mac: 'macOS',
  darwin: 'macOS',
  windows: 'Windows',
  Win32: 'Windows',
  win32: 'Windows',
  linux: 'Linux',
};

/** Keep unusual platform labels readable without guessing what OS they describe. */
export const platform = (name: string) => (Object.hasOwn(SYSTEMS, name) ? SYSTEMS[name] : clean(name));

/** Never forward an arbitrary browser error, which can contain credentials, URLs or stack frames. */
export function failure(error: string) {
  const first = error.split(/[\r\n]/, 1)[0];
  if (/\b(timeout|timed out)\b/i.test(first)) return 'Timed out';
  if (/\b(cancelled|canceled|aborted)\b/i.test(first)) return 'Cancelled';
  return '';
}

/** Keep zero visible when a playbook was saved without any steps. */
export const steps = (n: number) => `${n} step${n === 1 ? '' : 's'}`;
