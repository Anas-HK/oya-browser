/**
 * The one place a product event is emitted from. Each `track` function is a
 * seam another module calls beside its existing audit or usage call; it
 * returns at once, resolves who the event is about in the background, sends
 * the event to PostHog under an id (never an email) and, for the few events
 * that have one, a line to the ops Slack channel. Nothing here is awaited by a
 * request and nothing here is evidence.
 */
import type { ActivityBatch } from '../reporting/index.ts';
import * as analytics from '../../platform/analytics.ts';
import * as slack from '../../platform/ops-slack.ts';
import { CHANNEL, SLACK_LINES, type EventName, type EventProps, type SignupMethod, type Who } from './catalog.ts';
import { card } from './cards.ts';
import { CARD_MAX_CHARS } from '../../platform/constants.ts';
import { anonymous, keyLabel, nobody, person, whoHolds } from './who.ts';
import { CLIENTS, CLIENT_HEADER } from './constants.ts';

/** Sends analytics independently, an optional ops line, and a card only for business alerts. */
function send<K extends EventName>(name: K, who: Who, props: EventProps[K], sampledAt?: string) {
  const profile = who.email !== undefined;
  // The person is known by their user id; their email never goes to PostHog.
  analytics.capture(who.id, name, { ...props, $process_person_profile: profile }, sampledAt);
  const line = Object.hasOwn(SLACK_LINES, name) ? SLACK_LINES[name](who, props) : null;
  const text = businessEvent(name) && slack.enabled('product') ? card(name, who, props) : null;
  if (line && !(text && slack.preferBusinessCard())) slack.post(CHANNEL[name], line);
  if (text) slack.post('product', text, CARD_MAX_CHARS);
}

/** Someone who fetched a file: a stable fingerprint, never a person profile, so downloads count without naming anyone. */
const visitorWho = (visitor: string): Who => ({ id: visitor, label: '' });

/** Emits an event about whoever holds `key`, now or once the owner is known; never awaited. */
function emit<K extends EventName>(name: K, key: string | null, props: EventProps[K]) {
  if (!analytics.enabled() && !slackWanted(name)) return;
  const who = key ? whoHolds(key) : nobody;
  if (who instanceof Promise) void who.then((w) => send(name, w, props)).catch(() => {});
  else send(name, who, props);
}

/** Reuses signup routing as the business allowlist so the two presentations cannot drift. */
const businessEvent = (name: EventName) => Object.hasOwn(CHANNEL, name) && CHANNEL[name] === 'signups';

/** Whether a Slack channel will show the event, so nothing is resolved for an event nobody will see. */
const slackWanted = (name: EventName) =>
  (businessEvent(name) && slack.enabled('product')) || (Object.hasOwn(CHANNEL, name) && slack.enabled(CHANNEL[name]));

/** Which client a start came from, from the header it named itself in; anything else is plain REST. */
export function clientOf(headers: Record<string, unknown> = {}): EventProps['browser_started']['via'] {
  const named = String(headers[CLIENT_HEADER] || '');
  return CLIENTS.has(named) ? (named as 'mcp' | 'console') : 'rest';
}

/** A signed-in person, as a route already has them. */
type Person = {
  /** The user id. */
  id: string;
  /** The email, when the profile carries one. */
  email?: string | null;
};

/** A fixed mapping prevents event names from coming from an untrusted request. */
const LOCAL_EVENTS = {
  initialize: 'local_mcp_initialized',
  tool: 'local_mcp_tool_called',
  close: 'local_mcp_session_closed',
} as const;

/** Only timing and approved metadata cross the analytics boundary. */
function localActivity(id: string, user: string | null, { platform, version, events }: ActivityBatch) {
  for (const { kind, tool, duration_ms, outcome } of events) {
    if (!Object.hasOwn(LOCAL_EVENTS, kind)) continue;
    const fields = { platform, version, duration_ms, outcome, signed_in: !!user, $process_person_profile: !!user };
    analytics.capture(user || 'local-mcp-' + id, LOCAL_EVENTS[kind], kind === 'tool' ? { ...fields, tool } : fields);
  }
}

/** The seams. Each takes what the caller already has in hand and returns at once. */
export const track = {
  /** A person made an account, with a password or through Google or GitHub. */
  accountSignedUp: (user: Person, method: SignupMethod) =>
    send('account_signed_up', person(user.id, user.email), { method }),
  /** An agent signed itself up; it is known by its key until a person claims it, under the email it gave. */
  agentSignedUp: (key: string, email: string) =>
    send('agent_signed_up', { ...anonymous(key), email, label: `${email} (${keyLabel(key)})` }, {}),
  /** A person claimed an agent's key. */
  agentKeyClaimed: (user: Person) => send('agent_key_claimed', person(user.id, user.email), {}),
  /** An unclaimed agent key was refused a paid browser. */
  agentCloudRefused: (key: string, provider: string) => send('agent_cloud_refused', anonymous(key), { provider }),
  /** A signed-in person made an API key. */
  apiKeyCreated: (user: Person, projectId: string) =>
    send('api_key_created', person(user.id, user.email), { project_id: projectId }),
  /** A browser started for the key. */
  browserStarted: (key: string, props: EventProps['browser_started']) => emit('browser_started', key, props),
  /** A browser the key held is gone. */
  browserStopped: (key: string, props: EventProps['browser_stopped']) => emit('browser_stopped', key, props),
  /** A playbook was saved. */
  playbookSaved: (key: string, props: EventProps['playbook_saved']) => emit('playbook_saved', key, props),
  /** A playbook was replayed. */
  playbookReplayed: (key: string, props: EventProps['playbook_replayed']) => emit('playbook_replayed', key, props),
  /** Desktop batches are independent of the daily installation count. */
  localActivity,
  /** A new stateless client initialized. */
  mcpInitialized: (key: string, props: EventProps['mcp_initialized']) => emit('mcp_initialized', key, props),
  /** An MCP tool ran. */
  mcpToolCalled: (key: string, props: EventProps['mcp_tool_called']) => emit('mcp_tool_called', key, props),
  /** Playwright or another CDP client attached through the gateway. */
  cdpAttached: (key: string, props: EventProps['cdp_attached']) => emit('cdp_attached', key, props),
  /** The desktop app connected. */
  desktopConnected: (key: string, props: EventProps['desktop_connected']) => emit('desktop_connected', key, props),
  /** A key's desktop came back on another version. */
  desktopUpdated: (key: string, props: EventProps['desktop_updated']) => emit('desktop_updated', key, props),
  /** A file was served from /downloads, to `visitor` (a fingerprint of who asked, not a person). */
  downloadServed: (visitor: string, props: EventProps['download_served']) =>
    send('download_served', visitorWho(visitor), props),
  /** An installed app checked for an update. */
  updateChecked: (visitor: string, props: EventProps['update_checked']) =>
    send('update_checked', visitorWho(visitor), props),
  /** A person paid an invoice. */
  paymentReceived: (user: Person, props: EventProps['payment_received']) =>
    send('payment_received', person(user.id, user.email), props),
  /** A person's payment failed. */
  paymentFailed: (user: Person, props: EventProps['payment_failed']) =>
    send('payment_failed', person(user.id, user.email), props),
  /** Signed-in events omit the installation id to avoid joining earlier anonymous activity. */
  localMcpConnected: (id: string, user: string | null) =>
    analytics.capture(user || 'local-mcp-' + id, 'local_mcp_connected', {
      signed_in: !!user,
      $process_person_profile: !!user,
    }),
  /** Count registered servers separately from anonymous installs and their operators. */
  registeredServerCheckedIn: (
    id: string,
    { version, browsers }: EventProps['registered_server_checked_in'],
    sampledAt: string,
  ) => send('registered_server_checked_in', visitorWho('registered-server-' + id), { version, browsers }, sampledAt),
  /** A self-hosted server pinged, by its random install id. */
  installPinged: (installId: string, props: EventProps['install_pinged']) =>
    send('install_pinged', visitorWho(`install-${installId}`), props),
  /** A persona was created. */
  personaCreated: (key: string, props: EventProps['persona_created']) => emit('persona_created', key, props),
  /** An SDK run failed. */
  runFailed: (key: string, props: EventProps['run_failed']) => emit('run_failed', key, props),
  /** The server answered a 500 under a reference. */
  serverError: (key: string | null, props: EventProps['server_error']) => emit('server_error', key, props),
};
