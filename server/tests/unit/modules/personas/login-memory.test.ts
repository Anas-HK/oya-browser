/**
 * Unit tests for which personas' login state is in memory: nobody after boot,
 * a persona once it is opened, and nobody again once it is unused and saved.
 * A persona that is not loaded is refused rather than read as empty, a clear
 * is never undone by a read that began before it, and erasure removes the
 * stored row for good.
 */
import { describe, it, after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { ownDataDir } from '../../support/data-dir.ts';

ownDataDir('oya-login-memory-');
const cookies = await import('../../../../src/modules/personas/cookies.ts');
const { getConnection } = await import('../../../../src/platform/storage/index.ts');

/** The table login state is kept in. */
const TABLE = 'persona_logins';
/** The stored row for one persona, or undefined. */
const storedRow = async (id: string) => (await getConnection().select(TABLE, { id }))[0];
/** A valid cookie. */
const cookie = (name: string, value = 'v') => ({ name, value, domain: 'a.com' });
/** Stores a persona holding one cookie, and leaves it out of memory. */
async function stored(id: string, value = 'v') {
  await cookies.use(id, () => cookies.mergeDump(id, [cookie('sid', value)]));
  await cookies.drain();
}
/** How many times one persona's row was read. */
const readsOf = (select: any, id: string) =>
  select.mock.calls.filter((c) => c.arguments[0] === TABLE && c.arguments[1]?.id === id).length;

after(() => cookies.drain());
afterEach(() => {
  mock.restoreAll();
  cookies.usedBy(() => 0);
});

describe('at boot', () => {
  it('loads nobody’s login state, and reads no persona’s row', async () => {
    await stored('p-boot-a');
    await stored('p-boot-b');
    const select = mock.method(getConnection(), 'select');
    await cookies.restore();
    assert.deepEqual([cookies.isLoaded('p-boot-a'), cookies.isLoaded('p-boot-b')], [false, false]);
    assert.equal(readsOf(select, 'p-boot-a') + readsOf(select, 'p-boot-b'), 0);
  });
});

describe('opening', () => {
  it('reads a persona’s stored cookies and localStorage into memory', async () => {
    await cookies.use('p-open', () => {
      cookies.mergeDump('p-open', [cookie('sid', 'kept')]);
      cookies.mergeStorage('p-open', { 'https://a.com': { k: '1' } });
    });
    await cookies.drain();
    assert.equal(cookies.isLoaded('p-open'), false);
    await cookies.open('p-open');
    assert.equal(cookies.getAll('p-open')[0].value, 'kept');
    assert.deepEqual(cookies.getStorage('p-open'), { 'https://a.com': { k: '1' } });
  });

  it('opens a persona with nothing stored as empty', async () => {
    await cookies.open('p-new');
    assert.deepEqual([cookies.getAll('p-new'), cookies.getStorage('p-new')], [[], {}]);
  });

  it('reads the row once for callers that open together, and not at all once loaded', async () => {
    await stored('p-once');
    const select = mock.method(getConnection(), 'select');
    await Promise.all([cookies.open('p-once'), cookies.open('p-once'), cookies.open('p-once')]);
    await cookies.open('p-once');
    assert.equal(readsOf(select, 'p-once'), 1);
  });
});

describe('a persona that is not loaded', () => {
  it('refuses a read rather than answering empty', async () => {
    await stored('p-closed');
    assert.throws(() => cookies.getAll('p-closed'), { status: 409 });
    assert.throws(() => cookies.getStorage('p-closed'), { status: 409 });
    assert.throws(() => cookies.getForDomains('p-closed', ['a.com']), { status: 409 });
  });

  it('refuses every change, and leaves its stored row exactly as it was', async () => {
    await stored('p-intact');
    const before = await storedRow('p-intact');
    assert.throws(() => cookies.mergeDump('p-intact', [cookie('other')]), { status: 409 });
    assert.throws(() => cookies.mergeImport('p-intact', [cookie('other')]), { status: 409 });
    assert.throws(() => cookies.applyChange('p-intact', { cookie: cookie('other') }), { status: 409 });
    assert.throws(() => cookies.mergeStorage('p-intact', { 'https://a.com': {} }), { status: 409 });
    await cookies.drain();
    assert.deepEqual(await storedRow('p-intact'), before);
  });
});

describe('dropping from memory', () => {
  it('drops a persona once its changes are saved and nothing uses it', async () => {
    await cookies.open('p-drop');
    cookies.mergeDump('p-drop', [cookie('sid')]);
    assert.equal(cookies.isLoaded('p-drop'), true, 'kept while unsaved');
    await cookies.drain();
    assert.equal(cookies.isLoaded('p-drop'), false);
  });

  it('keeps a persona a browser is running as, and drops it when the browser lets go', async () => {
    cookies.usedBy((id) => (id === 'p-held' ? 1 : 0));
    await cookies.open('p-held');
    cookies.mergeDump('p-held', [cookie('sid')]);
    await cookies.drain();
    assert.equal(cookies.isLoaded('p-held'), true);
    cookies.usedBy(() => 0);
    cookies.settle('p-held');
    assert.equal(cookies.isLoaded('p-held'), false);
  });

  it('keeps a persona for as long as any caller is still working on it', async () => {
    let release!: () => void;
    const working = cookies.use('p-pinned', () => new Promise<void>((done) => (release = done)));
    await cookies.use('p-pinned', () => cookies.mergeDump('p-pinned', [cookie('sid')]));
    await cookies.drain();
    assert.equal(cookies.isLoaded('p-pinned'), true, 'the first caller still holds it');
    release();
    await working;
    assert.equal(cookies.isLoaded('p-pinned'), false);
  });

  it('never drops a change that has not been written', async () => {
    await cookies.open('p-unsaved');
    cookies.mergeDump('p-unsaved', [cookie('sid')]);
    cookies.settle('p-unsaved');
    assert.equal(cookies.isLoaded('p-unsaved'), true);
  });

  it('reopens with what was last saved', async () => {
    await stored('p-latest', 'first');
    await cookies.use('p-latest', () => cookies.mergeDump('p-latest', [cookie('sid', 'second')]));
    await cookies.drain();
    assert.equal(await cookies.use('p-latest', () => cookies.getAll('p-latest')[0].value), 'second');
  });

  it('a failed piece of work still lets go of the persona', async () => {
    await assert.rejects(
      cookies.use('p-failed', () => Promise.reject(new Error('work failed'))),
      /work failed/,
    );
    assert.equal(cookies.isLoaded('p-failed'), false);
  });
});

describe('clearing and erasing', () => {
  it('clears a persona that is not loaded, and removes its stored row', async () => {
    await stored('p-wipe');
    cookies.clear('p-wipe');
    await cookies.drain();
    assert.equal(await storedRow('p-wipe'), undefined);
    assert.deepEqual(await cookies.use('p-wipe', () => cookies.getAll('p-wipe')), []);
  });

  it('a read that began before a clear does not bring the cleared logins back', async () => {
    await stored('p-race');
    const db = getConnection();
    const real = db.select.bind(db);
    let answer!: () => void;
    const held = new Promise<void>((go) => (answer = go));
    // Only the first read of the row is held back; it answers with the row as it was before the clear.
    let reads = 0;
    mock.method(db, 'select', async (...args: Parameters<typeof real>) => {
      const first = reads++ === 0;
      const rows = await real(...args);
      if (first) await held;
      return rows;
    });
    const opening = cookies.open('p-race');
    cookies.clear('p-race');
    await cookies.drain();
    answer();
    await opening;
    assert.ok(reads > 1, 'the row was read again after the clear');
    assert.deepEqual(await cookies.use('p-race', () => cookies.getAll('p-race')), []);
    assert.equal(await storedRow('p-race'), undefined);
  });

  it('erases loaded and unloaded personas alike, and a later save does not recreate them', async () => {
    await stored('p-erase-cold');
    cookies.usedBy((id) => (id === 'p-erase-live' ? 1 : 0));
    await cookies.open('p-erase-live');
    cookies.mergeDump('p-erase-live', [cookie('sid')]);
    await cookies.drain();
    await cookies.erase(['p-erase-cold', 'p-erase-live']);
    await cookies.drain();
    assert.deepEqual([await storedRow('p-erase-cold'), await storedRow('p-erase-live')], [undefined, undefined]);
  });

  it('stores nothing more for an erased persona, even from a browser still connected as it', async () => {
    cookies.usedBy((id) => (id === 'p-erased-live' ? 1 : 0));
    await cookies.open('p-erased-live');
    await cookies.erase(['p-erased-live']);
    cookies.mergeDump('p-erased-live', [cookie('sid')]);
    await cookies.drain();
    assert.equal(await storedRow('p-erased-live'), undefined);
    assert.deepEqual(await getConnection().select('persona_login_summaries', { id: 'p-erased-live' }), []);
  });

  it('opens an erased persona as empty, without reading storage', async () => {
    await stored('p-erased-cold');
    await cookies.erase(['p-erased-cold']);
    const select = mock.method(getConnection(), 'select');
    assert.deepEqual(await cookies.use('p-erased-cold', () => cookies.getAll('p-erased-cold')), []);
    assert.equal(readsOf(select, 'p-erased-cold'), 0);
  });

  it('keeps a persona that is filled again after a clear', async () => {
    await stored('p-refill');
    await cookies.use('p-refill', () => {
      cookies.clear('p-refill');
      cookies.mergeDump('p-refill', [cookie('sid', 'fresh')]);
    });
    await cookies.drain();
    assert.equal(await cookies.use('p-refill', () => cookies.getAll('p-refill')[0].value), 'fresh');
  });
});
