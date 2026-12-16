/** A public read starts a standard Oya Cloud browser under a fresh identity, and always stops it. */
import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, it, mock } from 'node:test';
import { ownDataDir, restoreEnv } from '../../support/data-dir.ts';

ownDataDir('oya-assistant-browser-');
/** The settings a deployment with Oya Cloud has, on a runtime this test owns. */
const CLOUD = {
  OYA_CLOUD_API_KEY: 'cloud-key',
  OYA_CLOUD_SNAPSHOT: 'oya-browser:1',
  OYA_PUBLIC_WS_URL: 'wss://oya.example/ws',
  OYA_CLOUD_RUNTIME: 'fake',
};
const saved = Object.fromEntries(Object.keys(CLOUD).map((name) => [name, process.env[name]]));
Object.assign(process.env, CLOUD);
after(() => Object.entries(saved).forEach(([name, value]) => restoreEnv(name, value)));

const { control } = await import('../../../../src/modules/control/service.ts');
const { WORKERS } = await import('../../../../src/drivers/sandbox/worker.ts');
const { create } = await import('../../../../src/modules/assistants/records.ts');
const { lookup } = await import('../../../../src/modules/assistants/browser.ts');
const { publicPersonaId } = await import('../../../../src/modules/personas/index.ts');
const { container } = await import('../../../../src/app/container.ts');
const { SLOT_WAIT_MS } = await import('../../../../src/modules/assistants/constants.ts');

let key: string;
let project: string;
/** A public address that needs no DNS answer. */
const PAGE = 'https://93.184.216.34/timetable';
let fake;
let n = 0;

/** A running turn on a fresh assistant and contact, so hourly counters never carry between tests. */
async function turn() {
  const { id: assistant } = await create(project, { name: 'Test', instructions: 'Be brief' });
  const row = { id: 'turn-' + ++n, project, assistant, identity: 'contact-' + n, state: 'running' };
  await control().store.transact((tx) => tx.put('assistant_turn', row.id, row));
  return row;
}
/** Enough text that a page counts as fully rendered, not a shell still waiting for its timetable. */
const BODY = ' class '.repeat(300);
/** The browser's command route: `pages` are what successive `analyze` calls report, the last one repeating. */
function commands(...pages) {
  const navigated = [];
  const fetched = mock.method(globalThis, 'fetch', async (_url, init) => {
    const { action, params } = JSON.parse(init.body);
    if (action === 'navigate') navigated.push(params.url);
    if (action !== 'analyze') return { ok: true, json: async () => ({ ok: true, data: {} }) };
    const page = pages.length > 1 ? pages.shift() : pages[0];
    const data = { ...page, markdown: page.markdown + BODY };
    return { ok: true, json: async () => ({ ok: true, data }) };
  });
  return Object.assign(fetched, { navigated });
}
/** A command route that shows whichever page was navigated to last. */
function pages(site: Record<string, object & { markdown: string }>) {
  let at = '';
  return async (_url, init) => {
    const { action, params } = JSON.parse(init.body);
    if (action === 'navigate') at = params.url;
    const data = action === 'analyze' ? { ...site[at], markdown: site[at].markdown + BODY } : {};
    return { ok: true, json: async () => ({ ok: true, data }) };
  };
}
beforeEach(async (t) => {
  // Fake workers have no cleanup loop to release a previous test's slots.
  key = 'assistant-browser-fixture-' + t.name;
  project = (await control().project(key)).id;
  fake = { id: 'fake', ownAccount: () => false, settings: () => ({}), missing: () => [] };
  fake.create = mock.fn(async () => ({ id: 'fake-1' }));
  WORKERS.fake = fake;
  mock.method(control(), 'session', async () => ({ state: 'ready' }));
  // The licence's cap on open cloud browsers is the billing module's rule, tested there.
  mock.method(container.billing.entitlements, 'admitCloud', async () => {});
});
afterEach(() => {
  mock.restoreAll();
  delete WORKERS.fake;
});

it('reads the page on a standard cloud browser reserved under its own fresh identity, then stops it', async () => {
  const reserve = mock.method(control(), 'reserve');
  const cancel = mock.method(control(), 'cancel');
  commands({ url: PAGE, markdown: 'Yoga 18:30', elements: [] });
  const page = await lookup(key, await turn(), { url: PAGE });
  assert.equal(page.text.includes('Yoga 18:30'), true);
  const asked = reserve.mock.calls[0].arguments[1];
  assert.equal(asked.provider, 'oya-cloud');
  assert.equal(asked.persona, publicPersonaId(asked.id));
  assert.equal(asked.request.governed, undefined);
  const spec = fake.create.mock.calls[0].arguments[1];
  assert.match(JSON.stringify(spec), new RegExp(asked.id));
  assert.equal(cancel.mock.calls[0].arguments[1], asked.id);
});

it('starts no browser and keeps no record when Oya Cloud is not set up', async () => {
  fake.settings = () => null;
  const before = (await control().store.list('assistant_lookup')).length;
  await assert.rejects(lookup(key, await turn(), { url: PAGE }), /Browser unavailable/);
  assert.equal(fake.create.mock.callCount(), 0);
  assert.equal((await control().store.list('assistant_lookup')).length, before);
});

it('stops the browser and clears its record when the page cannot be read', async () => {
  const cancel = mock.method(control(), 'cancel');
  mock.method(globalThis, 'fetch', async () => ({ ok: false, json: async () => ({ ok: false }) }));
  await assert.rejects(lookup(key, await turn(), { url: PAGE }), /could not read/);
  assert.equal(cancel.mock.callCount(), 1);
});

it('refuses a private address before any browser is reserved', async () => {
  await assert.rejects(lookup(key, await turn(), { url: 'https://10.0.0.5/admin' }));
  assert.equal(fake.create.mock.callCount(), 0);
});

/** A turn whose assistant was given one of the project's saved browser profiles. */
async function profiledTurn() {
  const profile = container.personas.create(key, { name: 'Venue logins ' + n });
  return { ...(await turn()), browserProfileId: profile.id };
}

it("opens a builder-listed address on the assistant's own browser profile", async () => {
  const reserve = mock.method(control(), 'reserve');
  commands({ url: PAGE, markdown: 'Members area', elements: [] });
  const profiled = await profiledTurn();
  await lookup(key, profiled, { url: PAGE, signedIn: true });
  assert.equal(reserve.mock.calls[0].arguments[1].persona, profiled.browserProfileId);
});

it('keeps a read the builder did not list on a fresh identity even when the assistant has a profile', async () => {
  const reserve = mock.method(control(), 'reserve');
  commands({ url: PAGE, markdown: 'Public page', elements: [] });
  await lookup(key, await profiledTurn(), { url: PAGE });
  const asked = reserve.mock.calls[0].arguments[1];
  assert.equal(asked.persona, publicPersonaId(asked.id));
});

it('never reads from a browser that enrolled as a different identity than the one reserved', async () => {
  mock.method(control(), 'session', async () => ({ state: 'ready', persona: 'default' }));
  const fetched = commands({ url: PAGE, markdown: 'Owner inbox', elements: [] });
  await assert.rejects(lookup(key, await profiledTurn(), { url: PAGE, signedIn: true }), /identity changed/);
  assert.equal(fetched.mock.callCount(), 0);
});

it('offers no tokenised link from a page that was read signed in', async () => {
  const elements = [
    { href: 'https://93.184.216.34/export?token=secret', text: 'Export' },
    { href: 'https://93.184.216.34/classes', text: 'Classes' },
  ];
  commands({ url: PAGE, markdown: 'Members area', elements });
  const page = await lookup(key, await profiledTurn(), { url: PAGE, signedIn: true });
  assert.deepEqual(
    page.links.map((link) => link.url),
    ['https://93.184.216.34/classes'],
  );
});

it('waits for a page that is still filling in, so a timetable that arrives late is read', async () => {
  commands(
    { url: PAGE, markdown: 'TIMETABLE', elements: [] },
    { url: PAGE, markdown: 'TIMETABLE 18:00 Vinyasa, 10 spots', elements: [] },
  );
  const page = await lookup(key, await turn(), { url: PAGE });
  assert.match(page.text, /18:00 Vinyasa/);
});

it('opens the one link the caller picks in the same browser', async () => {
  const timetable = 'https://93.184.216.34/classes';
  const fetched = commands({ url: PAGE, markdown: 'Home', elements: [{ href: timetable, text: 'Classes' }] });
  const page = await lookup(key, await turn(), { url: PAGE }, async (first) => first.links[0].url);
  assert.deepEqual(fetched.navigated, [PAGE, timetable]);
  assert.equal(fake.create.mock.callCount(), 1);
  assert.match(page.text, /Home/);
});

it('never follows a link from a page read on the signed-in profile', async () => {
  const fetched = commands({
    url: PAGE,
    markdown: 'Members',
    elements: [{ href: PAGE + '/account', text: 'Account' }],
  });
  await lookup(key, await profiledTurn(), { url: PAGE, signedIn: true }, async (first) => first.links[0].url);
  assert.deepEqual(fetched.navigated, [PAGE]);
});

/** The refusal a full project gives. */
const full = (code = 'quota_exceeded') => Object.assign(Error('Browser limit reached'), { code });
/** How many reads are on record. */
const lookups = async () => (await control().store.list('assistant_lookup')).length;

it('reads several pages of one reply in one browser, each in a tab of its own', async () => {
  const cancel = mock.method(control(), 'cancel');
  const other = 'https://93.184.216.34/prices';
  const fetched = commands({ url: PAGE, markdown: 'Yoga', elements: [] });
  const reply = await turn();
  await Promise.all([lookup(key, reply, { url: PAGE }), lookup(key, reply, { url: other })]);
  const sent = fetched.mock.calls.map(({ arguments: [, init] }) => ({
    lane: init.headers['x-oya-agent'],
    ...JSON.parse(init.body),
  }));
  const opened = sent.filter((c) => c.action === 'navigate');
  assert.equal(fake.create.mock.callCount(), 1);
  assert.deepEqual(opened.map((c) => c.params.url).sort(), [other, PAGE]);
  assert.equal(new Set(opened.map((c) => c.lane)).size, 2);
  assert.ok(sent.every((c) => opened.some((o) => o.lane === c.lane)));
  assert.equal(cancel.mock.callCount(), 1);
});

it('never reads for two contacts in one browser', async () => {
  commands({ url: PAGE, markdown: 'Yoga', elements: [] });
  const [one, two] = [await turn(), await turn()];
  await Promise.all([lookup(key, one, { url: PAGE }), lookup(key, two, { url: PAGE })]);
  assert.equal(fake.create.mock.callCount(), 2);
});

it('keeps a signed-in read and a public read of one reply in separate browsers', async () => {
  commands({ url: PAGE, markdown: 'Members', elements: [] });
  const reply = await profiledTurn();
  await Promise.all([lookup(key, reply, { url: PAGE, signedIn: true }), lookup(key, reply, { url: PAGE })]);
  assert.equal(fake.create.mock.callCount(), 2);
});

it('gives a search its own browser, so it is not cut short by reads that started before it', async () => {
  commands({ url: 'https://search.yahoo.com/search?p=yoga', markdown: 'Yoga', elements: [] });
  const reply = await turn();
  const page = lookup(key, reply, { url: PAGE }).catch(() => null);
  await lookup(key, reply, { query: 'yoga' }).catch(() => null);
  await control().store.transact(async (tx) => {
    const row = await tx.get('assistant_turn', reply.id);
    tx.put('assistant_turn', reply.id, { ...row, state: 'done' });
  });
  await page;
  assert.equal(fake.create.mock.callCount(), 2);
});

it('waits for a free browser when the project is full, counted once and under the same id', async () => {
  const real = control().reserve.bind(control());
  let tries = 0;
  const reserve = mock.method(control(), 'reserve', async (...args: Parameters<typeof real>) => {
    if (++tries === 1) throw full();
    return real(...args);
  });
  const counted = mock.method(container.billing.entitlements, 'admitCloud', async () => {});
  commands({ url: PAGE, markdown: 'Yoga 18:30', elements: [] });
  const page = await lookup(key, await turn(), { url: PAGE });
  assert.match(page.text, /18:30/);
  assert.equal(reserve.mock.calls[0].arguments[1].id, reserve.mock.calls[1].arguments[1].id);
  assert.equal(counted.mock.callCount(), 1);
});

it('does not wait on any other refusal', async () => {
  const reserve = mock.method(control(), 'reserve', async () => Promise.reject(full('hourly_quota')));
  await assert.rejects(lookup(key, await turn(), { url: PAGE }), /limit reached/);
  assert.equal(reserve.mock.callCount(), 1);
});

it('stops waiting when the reply has ended, and leaves no record', async () => {
  const before = await lookups();
  const reply = await turn();
  mock.method(control(), 'reserve', async () => {
    await control().store.transact(async (tx) => {
      const row = await tx.get('assistant_turn', reply.id);
      tx.put('assistant_turn', reply.id, { ...row, state: 'done' });
    });
    throw full();
  });
  await assert.rejects(lookup(key, reply, { url: PAGE }), /Turn ended/);
  assert.equal(await lookups(), before);
});

it('gives up after SLOT_WAIT_MS when no browser frees up, and leaves no record', async () => {
  const before = await lookups();
  const reply = await turn();
  mock.method(control(), 'reserve', async () => {
    const late = Date.now() + SLOT_WAIT_MS;
    mock.method(Date, 'now', () => late);
    throw full();
  });
  await assert.rejects(lookup(key, reply, { url: PAGE }), /limit reached/);
  assert.equal(await lookups(), before);
});

it('brings the first page along with the one followed from it', async () => {
  const timetable = 'https://93.184.216.34/classes';
  const home = { url: PAGE, markdown: 'Drop-in £14', elements: [{ href: timetable, text: 'Classes' }] };
  mock.method(globalThis, 'fetch', pages({ [PAGE]: home, [timetable]: { url: timetable, markdown: 'Widget' } }));
  const page = await lookup(key, await turn(), { url: PAGE }, async (first) => first.links[0].url);
  assert.equal(page.url, timetable);
  assert.match(page.text, /Widget/);
  assert.equal(page.from.url, PAGE);
  assert.match(page.from.text, /Drop-in £14/);
});

it('keeps the first page when the followed one cannot be opened', async () => {
  const home = { url: PAGE, markdown: 'Drop-in £14', elements: [{ href: 'https://10.0.0.5/x', text: 'Classes' }] };
  commands(home);
  const page = await lookup(key, await turn(), { url: PAGE }, async (first) => first.links[0].url);
  assert.equal(page.url, PAGE);
  assert.equal(page.from, undefined);
});
