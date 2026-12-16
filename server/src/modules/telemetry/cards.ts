/** Detailed business alerts and formatting-only activity cards. */
import { SECONDS_PER_HOUR, SECONDS_PER_MINUTE } from '../../platform/constants.ts';
import { CARD_DIVIDER_CHARS, CARD_MIN_SESSION_SECONDS } from './constants.ts';
import { BUSINESS_DETAILS, type EventName, type EventProps, type Who } from './catalog.ts';
import { HEADLINES, field, platform, row, steps } from './messages.ts';

/** How a replay ended, as a card says it. */
const OUTCOMES: Record<EventProps['playbook_replayed']['outcome'], string> = {
  ok: 'Ran as saved',
  healed: 'Healed by the agent',
  handed_over: 'Handed to a person',
  failed: 'Failed',
};

/** How long something took, as a person reads it. */
export function duration(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  const [h, m] = [Math.floor(s / SECONDS_PER_HOUR), Math.floor((s % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE)];
  if (h) return `${h}h ${m}m`;
  return m ? `${m}m ${s % SECONDS_PER_MINUTE}s` : `${s}s`;
}

/** Preserve formatting-only activity cards and their suppression rules for callers outside delivery. */
export const CARD_DETAILS: { [K in EventName]?: (props: EventProps[K]) => string[] | null } = {
  ...BUSINESS_DETAILS,
  agent_cloud_refused: (p) => [p.provider, 'Unclaimed agent key'],
  browser_started: (p) =>
    p.first ? [p.provider, field('Via ', p.via), p.persona ? 'Named persona' : 'Default persona'] : null,
  browser_stopped: (p) => (p.seconds >= CARD_MIN_SESSION_SECONDS ? [p.provider, duration(p.seconds)] : null),
  playbook_saved: (p) => [steps(p.steps)],
  playbook_replayed: (p) => [steps(p.steps), Object.hasOwn(OUTCOMES, p.outcome) ? OUTCOMES[p.outcome] : ''],
  cdp_attached: (p) => [p.provider],
  desktop_connected: (p) => (p.first ? [platform(p.platform), p.version] : null),
  desktop_updated: (p) => [platform(p.platform), field('From ', p.from), field('To ', p.to)],
  download_served: (p) =>
    p.via === 'web' && p.file_type === 'installer'
      ? [platform(p.platform), p.version, field('From ', p.source), field('Client ', p.client)]
      : null,
  persona_created: (p) => [p.has_proxy ? 'Proxy enabled' : 'No proxy'],
  server_error: (p) => [field('Ref ', p.ref), p.method, p.route],
};

/** Keep the same divider on both sides of each alert. */
const DIVIDER = '━'.repeat(CARD_DIVIDER_CHARS);

/** Keep business metadata on labeled rows and omit any absent detail block. */
function businessCard(name: EventName, who: Who, details: string[]) {
  const actor = row(who.label) || 'anonymous visitor';
  const head = [DIVIDER, `📌 Event: ${name}`, `👤 User: ${actor}`];
  const rows = details.filter(Boolean);
  if (rows.length) head.push('', ...rows);
  return [...head, '', `🕒 Time: ${new Date().toISOString()}`, DIVIDER].join('\n');
}

/** Preserve the compact rendering for activity outside the business feed. */
export function card<K extends EventName>(name: K, who: Who, props: EventProps[K]): string | null {
  const details = Object.hasOwn(CARD_DETAILS, name) ? CARD_DETAILS[name](props) : null;
  if (!details || !Object.hasOwn(HEADLINES, name)) return null;
  if (Object.hasOwn(BUSINESS_DETAILS, name)) return businessCard(name, who, details);
  return [HEADLINES[name as keyof typeof HEADLINES], row(who.label), row(...details)].filter(Boolean).join('\n');
}
