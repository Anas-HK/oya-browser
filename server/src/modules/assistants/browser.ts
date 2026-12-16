/**
 * Read public pages through a fresh Oya Cloud browser owned only by this turn, started the way any app starts one.
 * Pages a reply reads together share that browser, a tab each: a browser per page let one reply about three venues
 * take most of a project's browsers, and the next contact's reads were refused.
 */
import { profileSettings } from './profiles.ts';
import { view } from './records.ts';
import { isPublicPersona, publicPersonaId } from '../personas/index.ts';
import { bookProvision } from '../browsers/lifecycle/provision.ts';
import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { container } from '../../app/container.ts';
import { assertSafeTarget, isPrivateAddress } from '../../platform/net-guard.ts';
import { QUOTAS } from '../../platform/limits.ts';
import { Status } from '../../platform/http-status.ts';
import { control, terminal } from '../control/service.ts';
import { checkSandboxLaunch, createSandbox, isConfigured as sandboxConfigured } from '../../drivers/sandbox.ts';
import { isUnclaimedAgentKey } from '../auth/service.ts';
import { analysisText } from '../agent/element-index.ts';
import { ROUTINE_SELF_URL } from '../routines/constants.ts';
import { LOOKUP_MS, PAGE_CHARS, READY_POLL_MS, SEARCH_LINKS, SLOT_POLL_MS, SLOT_WAIT_MS } from './constants.ts';
import { SETTLE_MAX_MS, SETTLE_POLL_MS, SETTLE_QUIET_MS, THIN_PAGE_CHARS } from './constants.ts';
import { admitLookup } from './lookup-admission.ts';
import { SharedBrowsers } from './shared-browser.ts';

/** Reject credentials, ports and private destinations before any browser is provisioned. */
export async function destination(input) {
  const url = input.url ? new URL(input.url) : new URL('https://search.yahoo.com/search');
  if (!input.url) url.searchParams.set('p', String(input.query || '').slice(0, PAGE_CHARS));
  if (url.username || url.password || url.port || (!input.url && !input.query)) throw Error('Invalid public address');
  const { addresses } = await assertSafeTarget(url.href, { protocols: ['https:', 'http:'], label: 'Assistant lookup' });
  if (!addresses.length || addresses.some(isPrivateAddress)) throw Error('Private address');
  return url;
}
/**
 * Pin the browser to the user's project. A builder-listed address opens on the assistant's own browser profile,
 * signed in as the builder left it; every other read gets a fresh identity with no credentials or shared cookies.
 */
async function allocate(key, turn, input) {
  if (!sandboxConfigured(key) || (await isUnclaimedAgentKey(key))) throw Error('Browser unavailable');
  await container.billing.entitlements.admitCloud(key, 1);
  const id = randomUUID();
  const settings = await profileSettings(key, turn.browserProfileId);
  const profile = input.signedIn && settings ? turn.browserProfileId : null;
  return remember(turn, id, profile || publicPersonaId(id), settings);
}
/** Identify the temporary profile and session to dispose after this turn. */
const lookupRow = (turn, id, persona) => ({
  id,
  persona,
  turn: turn.id,
  project: turn.project,
  assistant: turn.assistant,
  until: Date.now() + LOOKUP_MS,
});
/** Keep ownership durable before reserving a browser. */
async function remember(turn, id, persona, settings) {
  const row = { ...lookupRow(turn, id, persona), settings };
  await control().store.transact((tx) => tx.put('assistant_lookup', id, row));
  return row;
}
/** Admit under the project's own browser quotas, exactly as a start through the API is, then launch the sandbox. */
async function launch(key, row) {
  checkSandboxLaunch(key);
  await reserved(key, row);
  await control().assertProvisioning(key, row.id);
  const made = await createSandbox({ apiKey: key, browserId: row.id, persona: row.persona, name: LOOKUP_NAME });
  bookProvision(key, 1, [made], []);
  await control().complete(key, row.id, Status.CREATED, { id: row.id, status: 'starting' });
}
/** Wait a little for one of the project's browsers to free up: refusing at once failed a busy project's reads. */
async function reserved(key, row) {
  for (const giveUp = Date.now() + SLOT_WAIT_MS; ; await pause(SLOT_POLL_MS)) {
    await live(row);
    const full = await refusedForRoom(key, row);
    if (!full) return;
    if (Date.now() >= giveUp) throw full;
  }
}
/** The refusal of a full project or profile, which may pass; undefined once reserved. Every other refusal is final. */
const refusedForRoom = (key, row) =>
  control()
    .reserve(key, reservation(key, row))
    .then(
      () => undefined,
      (e) => {
        if (e.code !== 'quota_exceeded') throw e;
        return e;
      },
    );
/** What the project sees this browser called while it is open. */
const LOOKUP_NAME = 'Assistant web lookup';
/** A standard Oya Cloud browser under the reservation's own id, held to its profile's own cap on open browsers. */
function reservation(key, row) {
  const personaLimit = container.personas.get(key, row.persona)?.maxConcurrent;
  const limits = { personaLimit, maxConcurrent: QUOTAS.browsers, hourlyLimit: QUOTAS.sandboxesPerHour };
  const provider = 'oya-cloud';
  return { id: row.id, persona: row.persona, provider, managed: true, request: { provider }, ...limits };
}
/** Confirm the turn and its device generation still own a live lookup. */
async function live(row) {
  if (Date.now() >= row.until) throw Error('Browser lookup timed out');
  const turn = await control().store.get('assistant_turn', row.turn);
  if (turn?.state !== 'running') throw Error('Turn ended');
  const agent = await control().store.get('assistant', turn.assistant);
  if (!agent || !view(agent).plugins.includes('public-web')) throw Error('Public browsing disabled');
  await checkDevice(turn);
}
/** Fence public reads against replacing the WhatsApp device. */
async function checkDevice(turn) {
  if (
    turn.generation &&
    (await control().store.get('assistant_device', turn.assistant))?.generation !== turn.generation
  )
    throw Error('Device unlinked');
}
/** The server's authenticated native command route retains ownership and governance across replicas. */
async function command(key, row, action, params) {
  await live(row);
  const res = await invoke(key, row, action, params);
  const result = await res.json();
  if (!res.ok || !result.ok) throw Error('Oya could not read the page');
  return result.data;
}
/** Dispatch only to the API server configured by the deployer. */
function invoke(key, row, action, params) {
  return fetch(ROUTINE_SELF_URL + '/api/browsers/' + row.id + '/command', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(Math.max(1, row.until - Date.now())),
    // The lane is what gives each read its own tab, so reads side by side never navigate each other's page.
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'x-oya-agent': row.lane },
    body: JSON.stringify({ action, params }),
  });
}
/** A browser that enrolled as anything but the reserved identity, such as the key's default profile, is never read from. */
function sameIdentity(session, row) {
  if (session.persona && session.persona !== row.persona) throw Error('Browser identity changed');
}
/** The browser dials in on its own a little after its sandbox starts. */
async function connected(key, row) {
  for (;;) {
    await live(row);
    const s = await control().session(key, row.id);
    if (s.state === 'ready') return sameIdentity(s, row);
    if (terminal.has(s.state) || s.state === 'cleanup_pending') throw Error('Browser stopped');
    await pause(READY_POLL_MS);
  }
}
/** Return only rendered text and the URL actually observed by Oya. */
async function read(key, row, url) {
  await connected(key, row);
  return open(key, row, url);
}
/** Load one address in the turn's browser and read it once it has settled. */
async function open(key, row, url) {
  await command(key, row, 'navigate', { url: url.href });
  return rendered(key, row, url);
}
/**
 * Read the one link the caller picks from the first page in the same browser: starting a second browser for it
 * doubled the wait. The first page comes along as `from`: a venue's timetable is often an outside widget that shows
 * nothing here, and dropping the home page then left the reply with no facts at all. A signed-in profile never
 * follows, because the contact's words steer which link is picked.
 */
async function followed(key, row, page, next) {
  if (!next || !isPublicPersona(row.persona)) return page;
  const chosen = await Promise.resolve(next(page)).catch(() => undefined);
  if (!chosen) return page;
  return destination({ url: chosen })
    .then((url) => open(key, row, url))
    .then((second) => withFirst(second, page))
    .catch(() => page);
}
/** The followed page with the one it was found on, unless the link led back to the same page. */
const withFirst = (second, { url, text }) => (second.url === url ? second : { ...second, from: { url, text } });
/** The observed page is the requested host on a standard port: a redirect to another host or to a service port is never read. */
function onSite(observed, url) {
  if (!observed) return false;
  const seen = new URL(observed);
  return seen.hostname === url.hostname && !seen.port;
}
/**
 * Wait for the requested host's document, then for it to stop filling in: venue timetables and booking widgets
 * arrive seconds after the page shell, and a read taken at first paint saw a heading and no class times.
 */
async function rendered(key, row, url) {
  const seen = { size: -1, changed: 0, first: 0 };
  for (;;) {
    const data = await command(key, row, 'analyze', { format: 'markdown' });
    const here = onSite(data?.url, url) && (data.markdown?.trim() || data.blocks?.length);
    if (here && settled(seen, analysisText(data).length)) return pageOf(data);
    await pause(here ? SETTLE_POLL_MS : READY_POLL_MS);
  }
}
/** What a read returns: bounded text, the observed address and the links offered for one follow. */
const pageOf = (data) => ({ url: data.url, text: analysisText(data).slice(0, PAGE_CHARS), links: sourceLinks(data) });
/** Settled is unchanged text of a real page's length; a thin or ever-changing page is taken after the longest wait. */
function settled(seen, size, now = Date.now()) {
  seen.first ||= now;
  if (size !== seen.size) Object.assign(seen, { size, changed: now });
  const quiet = now - seen.changed >= SETTLE_QUIET_MS && size >= THIN_PAGE_CHARS;
  return quiet || now - seen.first >= SETTLE_MAX_MS;
}
/** Stop the session even on read failure, and leave a durable cleanup record while the profile is occupied. */
async function retire(key, row) {
  const session = await control().store.get('session', row.id);
  if (session && !terminal.has(session.state) && session.state !== 'cleanup_pending')
    await control().cancel(key, row.id);
  if (session && !terminal.has(session.state)) return;

  await control().store.transact((tx) => tx.delete('assistant_lookup', row.id));
}
/** Clean up abandoned resources after a worker restart as well as normal completion. */
export async function recoverLookups() {
  for (const row of await control().store.list('assistant_lookup')) {
    if (await stillLive(row)) continue;
    const project = await control().store.get('project', row.project);
    if (project?.key)
      await Promise.resolve()
        .then(() => retire(control().projectKey(project), row))
        .catch(() => {});
  }
}
/** Expired and erased turns no longer own browser resources. */
const stillLive = (row) =>
  live(row).then(
    () => true,
    () => false,
  );
/** No browser starts unless the assistant actually requests a lookup. */
export async function lookup(key, turn, input, next?) {
  const url = await destination(input);
  const signedIn = !!(input.signedIn && turn.browserProfileId);
  const page = await browsers.using(sharedBy(turn, input, signedIn), {
    start: () => start(key, turn, input),
    use: (row) => visit(key, { ...row, lane: randomUUID() }, url, next),
    stop: (row) => retire(key, row).catch(() => {}),
  });
  return signedIn ? withoutTokenLinks(page) : page;
}
/** The browsers open for replies in progress. */
const browsers = new SharedBrowsers();
/**
 * Which reads share a browser: one turn's, so never two contacts', and never a signed-in session with a page the
 * contact chose. A search starts later, once its query is planned, so it gets its own browser and its full time.
 */
const sharedBy = (turn, input, signedIn: boolean) => `${turn.id}/${signedIn}/${input.url ? 'page' : 'search'}`;
/** Count, record and launch one browser; a failed launch leaves nothing behind. */
async function start(key, turn, input) {
  await admitLookup(control().store, turn);
  const row = await allocate(key, turn, input);
  await launch(key, row).catch(async (e) => {
    await retire(key, row).catch(() => {});
    throw e;
  });
  return row;
}
/** A page read signed in offers no link carrying a query or fragment, where a site puts one-time export and share tokens. */
const withoutTokenLinks = (page) => ({ ...page, links: page.links.filter((link) => !/[?#]/.test(link.url)) });
/** Read the address in this read's own tab, then the one link the caller picks. */
const visit = async (key, row, url, next) => followed(key, row, await read(key, row, url), next);

/** Offer only URLs that were actually present in the public search document. */
function sourceLinks(data) {
  return (data.elements || [])
    .filter((e) => typeof e.href === 'string')
    .map((e) => sourceLink(e.href, e.text || e.label || '', data.url))
    .filter(Boolean)
    .slice(0, SEARCH_LINKS);
}
/** Recover Yahoo's encoded destination when available and skip search navigation controls. */
function sourceLink(href, title, base) {
  try {
    let url = new URL(href, base);
    const target = url.hostname === 'r.search.yahoo.com' && url.pathname.match(/\/RU=([^/]+)/)?.[1];
    if (target) url = new URL(decodeURIComponent(target));
    return sourceAllowed(url) ? { url: url.href, title: String(title).slice(0, PAGE_CHARS) } : null;
  } catch {
    return null;
  }
}

/** Public result links can use HTTP or HTTPS without embedded credentials. */
function sourceAllowed(url: URL) {
  return (
    ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.hostname.endsWith('.yahoo.com')
  );
}
