/**
 * Every product event by name, with the properties each carries and the one
 * Slack line some of them also post. Names are snake_case noun_verb. A property
 * is a small typed value; never a key, a URL, a name a person chose or page
 * content, so the catalog itself is the privacy rule.
 */
import { HEADLINES as H, failure, field, method, platform, row, steps } from './messages.ts';
import { CENT_DIGITS, CENTS, PROJECT_ID_CHARS, SELF_HOST_FREE_CAP } from './constants.ts';

/** Who an event is about, as an ops line names them: an email when the key has an owner, else a short key fingerprint. */
export type Who = {
  /** The PostHog distinct id: the user id, or the key fingerprint. */
  id: string;
  /** The person's email when known. */
  email?: string;
  /** What an ops line prints. */
  label: string;
};

/** How an account was made. */
export type SignupMethod = 'email' | 'google' | 'github';

/** Measurements shared by local and server MCP. */
export interface McpMetrics {
  /** Runtime platform of the MCP service. */ platform: string;
  /** Release of the application running that service. */ version: string;
  /** Monotonic elapsed milliseconds, including zero. */ duration_ms: number;
  /** No raw exception or result text. */ outcome: 'ok' | 'error' | 'refused' | 'timeout';
}

/** The properties of each event. */
export type EventProps = {
  /** A person made an account. */
  account_signed_up: {
    /** How: a password, or Google or GitHub. */
    method: SignupMethod;
  };
  /** An AI agent signed itself up for a key, naming the email of the person it works for. */
  agent_signed_up: Record<string, never>;
  /** A person claimed a key an agent had signed up for. */
  agent_key_claimed: Record<string, never>;
  /** An unclaimed agent key asked for a browser this server pays for, and was sent to be claimed. */
  agent_cloud_refused: {
    /** The provider it asked for. */
    provider: string;
  };
  /** A signed-in person made an API key. */
  api_key_created: {
    /** The project the key belongs to. */
    project_id: string;
  };
  /** A browser started for the key. */
  browser_started: {
    /** Which provider ran it. */
    provider: string;
    /** Whether it ran as a named persona. */
    persona: boolean;
    /** Which client asked for it. */
    via: 'rest' | 'mcp' | 'console';
    /** Whether this is the key's first browser ever: the activation moment. */
    first: boolean;
  };
  /** A browser the key held is gone. */
  browser_stopped: {
    /** Which provider ran it. */
    provider: string;
    /** How long it was connected. */
    seconds: number;
  };
  /** A playbook was saved. */
  playbook_saved: {
    /** How many steps it holds. */
    steps: number;
  };
  /** A playbook was replayed. */
  playbook_replayed: {
    /** How the run ended. */
    outcome: 'ok' | 'healed' | 'handed_over' | 'failed';
    /** How many steps it holds. */
    steps: number;
    /** Whether a step had to be repaired. */
    healed: boolean;
  };
  /** An MCP tool ran. */
  mcp_tool_called: McpMetrics & {
    /** The tool's name. */
    tool: string;
  };
  /** Stateless MCP initialization. */
  mcp_initialized: McpMetrics;
  /** A desktop initialized an MCP connection. */
  local_mcp_initialized: McpMetrics & { /** Whether proof was verified. */ signed_in: boolean };
  /** A desktop tool finished with a caller-visible outcome. */
  local_mcp_tool_called: McpMetrics & {
    /** Only known tool names, or unknown. */ tool: string;
    /** Whether proof was verified. */ signed_in: boolean;
  };
  /** An explicit DELETE closed a known session. */
  local_mcp_session_closed: McpMetrics & { /** Whether proof was verified. */ signed_in: boolean };
  /** A CDP client attached through the gateway. */
  cdp_attached: {
    /** Which provider the browser runs on. */
    provider: string;
  };
  /** The desktop app connected. */
  desktop_connected: {
    /** The desktop's platform, such as MacIntel. */
    platform: string;
    /** Whether this key had never connected a desktop before. */
    first: boolean;
    /** The app's version, or `unknown` for an app too old to say. */
    version: string;
  };
  /** A key's desktop app came back on a different version than it last connected with: an update landed. */
  desktop_updated: {
    /** The desktop's platform. */
    platform: string;
    /** The version it last connected with. */
    from: string;
    /** The version it runs now. */
    to: string;
  };
  /** An installer or update archive was served from /downloads. */
  download_served: {
    /** Which build: mac, windows, linux, or unknown. */
    platform: string;
    /** The release the file is from. */
    version: string;
    /** `installer` for a .dmg, .exe or .AppImage, `update` for the archive an app updates from. */
    file_type: 'installer' | 'update';
    /** `updater` when the app itself fetched it, `web` when a person did. */
    via: 'web' | 'updater';
    /** Where they came from: an ad or campaign the site noted, the site that linked the file, or `direct`. */
    source: string;
    /** The client when it is not a person's browser (a crawler, a script, an AI agent), '' for a browser. */
    client: string;
  };
  /** An installed app asked whether there is a newer release. */
  update_checked: {
    /** Which feed: mac, windows or linux. */
    platform: string;
    /** The version asking, or `unknown` for an app too old to say. */
    from_version: string;
  };
  /** A person paid an invoice: the first month of a plan, or a renewal that went through on its own. */
  payment_received: {
    /** What was paid, in cents. */
    amount_cents: number;
    /** Its currency, such as usd. */
    currency: string;
    /** Why the invoice was made: subscription_create for a new plan, subscription_cycle for a renewal. */
    reason: string;
  };
  /** A person's payment failed; Stripe will try again. */
  payment_failed: {
    /** What was due, in cents. */
    amount_cents: number;
    /** Its currency. */
    currency: string;
    /** How many times Stripe has tried. */
    attempt: number;
  };
  /** Successful local initialization, deduplicated on the server before analytics. */
  local_mcp_connected: {
    /** Only an authenticated dashboard pairing can supply attribution. */ signed_in: boolean;
  };
  /** A named registration checked in. It is independent of the anonymous license ping. */
  registered_server_checked_in: {
    /** Version reported by this server. */ version: string;
    /** Snapshot of connected browsers, including an idle server. */ browsers: number;
  };
  /** A self-hosted server sent its daily ping: anonymous, by a random install id. */
  install_pinged: {
    /** The release it runs. */
    version: string;
    /** Browsers connected when it pinged. */
    browsers: number;
    /** The most cloud browsers it ran at once since the last ping. */
    peak_cloud: number;
    /** Whether it runs under a license key. */
    licensed: boolean;
  };
  /** A persona was created. */
  persona_created: {
    /** Whether it was given a proxy. */
    has_proxy: boolean;
  };
  /** An SDK run failed. */
  run_failed: {
    /** The run's id. */
    run_id: string;
    /** The error the run failed with. */
    error: string;
  };
  /** The server answered a 500 under a reference. */
  server_error: {
    /** The reference in the body and the log line. */
    ref: string;
    /** The HTTP method. */
    method: string;
    /** The route template, or `middleware` when none matched. */
    route: string;
  };
};

/** An event name. */
export type EventName = keyof EventProps;

/** The channel an event's Slack line goes to; only account, key and payment events belong in signups. */
export const CHANNEL: Partial<Record<EventName, 'signups' | 'events'>> = {
  account_signed_up: 'signups',
  agent_signed_up: 'signups',
  agent_key_claimed: 'signups',
  api_key_created: 'signups',
  desktop_connected: 'events',
  download_served: 'events',
  playbook_saved: 'events',
  cdp_attached: 'events',
  server_error: 'events',
  run_failed: 'events',
  install_pinged: 'events',
  payment_received: 'signups',
  payment_failed: 'signups',
};

/** An amount in cents as money: $99.00, or 99.00 EUR in any other currency. */
export const money = (cents: number, currency: string) =>
  currency === 'usd'
    ? `$${(cents / CENTS).toFixed(CENT_DIGITS)}`
    : `${(cents / CENTS).toFixed(CENT_DIGITS)} ${currency.toUpperCase()}`;

/** How a payment's reason reads in Slack. */
const REASONS: Record<string, string> = {
  subscription_create: 'New plan',
  subscription_cycle: 'Renewal',
  subscription_update: 'Plan change',
};

/** A payment reason shared by lines and cards, with unknown Stripe reasons preserved. */
export const paymentReason = (reason: string) => (Object.hasOwn(REASONS, reason) ? REASONS[reason] : reason);

/** Keep actionable payment details and project references consistent in both presentations. */
export const BUSINESS_DETAILS = {
  account_signed_up: (p: EventProps['account_signed_up']) => [method(p.method)],
  agent_signed_up: () => [],
  agent_key_claimed: () => [],
  api_key_created: (p: EventProps['api_key_created']) => [field('Project ', p.project_id.slice(0, PROJECT_ID_CHARS))],
  payment_received: (p: EventProps['payment_received']) => [money(p.amount_cents, p.currency), paymentReason(p.reason)],
  payment_failed: (p: EventProps['payment_failed']) => [
    money(p.amount_cents, p.currency),
    field('Attempt ', p.attempt),
  ],
};

/** Keep the amount next to the outcome, ahead of a potentially long account label. */
function payment(title: string, who: Who, [amount, detail]: string[]) {
  return row(title, amount, who.label, detail);
}

/** The Slack line for each routed event. A suppressed event still reaches analytics. */
export const SLACK_LINES: { [K in EventName]?: (who: Who, props: EventProps[K]) => string | null } = {
  account_signed_up: (who, p) => row(H.account_signed_up, who.label, ...BUSINESS_DETAILS.account_signed_up(p)),
  agent_signed_up: (who) => row(H.agent_signed_up, who.label),
  agent_key_claimed: (who) => row(H.agent_key_claimed, who.label),
  api_key_created: (who, p) => row(H.api_key_created, who.label, ...BUSINESS_DETAILS.api_key_created(p)),
  desktop_connected: (who, p) =>
    p.first ? row(H.desktop_connected, who.label, platform(p.platform), p.version) : null,
  download_served: (_who, p) =>
    p.via === 'web' && p.file_type === 'installer'
      ? row(H.download_served, platform(p.platform), p.version, field('From ', p.source), field('Client ', p.client))
      : null,
  payment_received: (who, p) => payment(H.payment_received, who, BUSINESS_DETAILS.payment_received(p)),
  payment_failed: (who, p) => payment(H.payment_failed, who, BUSINESS_DETAILS.payment_failed(p)),
  install_pinged: (who, p) =>
    !p.licensed && p.peak_cloud > SELF_HOST_FREE_CAP
      ? row(
          H.install_pinged,
          field('Peak ', p.peak_cloud),
          'No license reported',
          field('Installation ', who.id),
          p.version,
        )
      : null,
  playbook_saved: (who, p) => row(H.playbook_saved, who.label, steps(p.steps)),
  cdp_attached: (who, p) => row(H.cdp_attached, who.label, p.provider),
  run_failed: (who, p) => row(H.run_failed, field('Run ', p.run_id), failure(p.error), who.label),
  server_error: (who, p) =>
    row(
      H.server_error,
      field('Ref ', p.ref),
      [field('', p.method), field('', p.route)].filter(Boolean).join(' '),
      who.label,
    ),
};
