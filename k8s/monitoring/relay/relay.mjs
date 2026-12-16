/** Turn authenticated Monitoring incidents into fixed Slack messages. Never forward log excerpts or links. */
const titles = new Map([
  ['health', 'Hosted browser API unavailable'],
  ['capacity', 'Hosted browser capacity below target'],
  ['restarts', 'Browser service crash loop'],
  ['failures', 'Browser provisioning failures'],
  ['memory', 'Browser service memory pressure'],
]);
const states = new Map([
  ['open', 'ALERT'],
  ['closed', 'RECOVERED'],
]);
const timeoutMs = 6000;
const scope = 'operator-cluster · oya-browser';
const incidentRoot = 'https://console.cloud.google.com/monitoring/alerting/incidents/';
const hookPattern = /^https:\/\/hooks\.slack\.com\/services\/[A-Z0-9]+\/[A-Z0-9]+\/[a-zA-Z0-9_-]+$/;

/** Ignore messages outside the deployed policy IDs, even if their display names look familiar. */
function incidentTitle(incident, config) {
  const name = incident?.condition?.name;
  if (typeof name !== 'string') return;
  const match = /^projects\/([^/]+)\/alertPolicies\/(\d+)\/conditions\/\d+$/.exec(name);
  if (!match || ![config.project, config.number].includes(match[1])) return;
  return titles.get(config.policies[match[2]]);
}

/** Use only a validated ID in a link constructed on the console origin. */
function render(event, config, now) {
  const stamp = scope + ' · ' + now.toISOString();
  if (event?.test === 'oya-monitor-delivery-v1') return 'TEST · Monitoring delivery check\n' + stamp;
  const i = event?.incident;
  const title = incidentTitle(i, config);
  const state = states.get(i?.state);
  const id = i?.incident_id;
  if (!title || !state || typeof id !== 'string' || !/^[a-zA-Z0-9_.-]{1,100}$/.test(id) || id.startsWith('.')) return;
  const link = incidentRoot + id + '?project=' + config.project;
  return state + ' · ' + title + '\n' + stamp + ' · <' + link + '|View incident>';
}

/** Decode only the dedicated subscription's envelope. Invalid input never reaches Slack. */
export function message(envelope, config, now = new Date()) {
  if (envelope?.subscription !== config.subscription) return;
  const data = envelope?.message?.data;
  if (typeof data !== 'string') return;
  return render(JSON.parse(Buffer.from(data, 'base64').toString('utf8')), config, now);
}

/** Pub/Sub retries non-acknowledged requests. Never follow redirects or log Slack's URL or response. */
export async function deliver(text, webhook, send = fetch) {
  if (!hookPattern.test(webhook)) throw Error('Invalid destination');
  const response = await send(webhook, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text, unfurl_links: false, unfurl_media: false }),
  });
  if (!response.ok || (await response.text()).trim() !== 'ok') throw Error('Delivery refused');
}
