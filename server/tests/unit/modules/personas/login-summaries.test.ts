/**
 * Unit tests for login summaries: what a persona's login state holds, answered
 * without loading it. A summary is saved with the state it describes, read
 * back at boot, built once for a deployment that never had them, and removed
 * with a cleared persona.
 */
import { describe, it, after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { ownDataDir } from '../../support/data-dir.ts';

ownDataDir('oya-login-summaries-');
const cookies = await import('../../../../src/modules/personas/cookies.ts');
const { sealText } = await import('../../../../src/platform/secrets.ts');
const { getConnection } = await import('../../../../src/platform/storage/index.ts');
const { LOGIN_BACKFILL_PAGE, LOGIN_BACKFILL_RETRY_MS } = await import('../../../../src/modules/personas/constants.ts');

/** The table login state is kept in. */
const LOGINS = 'persona_logins';
/** The table summaries are kept in. */
const SUMMARIES = 'persona_login_summaries';
/** A valid cookie on `domain`. */
const cookie = (name: string, domain = 'a.com') => ({ name, value: 'secret-value', domain });
/** A login state stored as a server from before summaries left it: sealed, with no summary beside it. */
const oldRow = (id: string, cookies: object[]) => ({
  id,
  value: sealText(`login:${id}`, {
    cookies,
    origins: { 'https://c.com': { k: '1' } },
    updatedAt: '2026-01-01T00:00:00.000Z',
  }),
  updated_at: new Date().toISOString(),
});
/** Makes storage look as a server from before summaries left it: no summaries, and no mark that they were built. */
const forgetBuilt = () => getConnection().delete(SUMMARIES, {});
/** Boots the store and waits for the build that runs behind it. */
async function bootAndBuild() {
  await cookies.restore();
  await cookies.summariesBuilt();
}
/** How many times the login table was read. */
const loginReads = (select: any) => select.mock.calls.filter((c) => c.arguments[0] === LOGINS).length;

after(() => cookies.drain());
afterEach(() => mock.restoreAll());

describe('a summary', () => {
  it('is saved with the state, and answered for an unloaded persona without reading its row', async () => {
    await cookies.use('p-sum', () => {
      cookies.mergeDump('p-sum', [cookie('a', '.a.com'), cookie('b', 'b.com')]);
      cookies.mergeStorage('p-sum', { 'https://c.com': { token: 'secret-value' } });
    });
    await cookies.drain();
    const select = mock.method(getConnection(), 'select');
    const summary = cookies.summary('p-sum');
    assert.equal(cookies.isLoaded('p-sum'), false);
    assert.deepEqual([summary.cookies, summary.sites], [2, ['a.com', 'b.com', 'c.com']]);
    assert.ok(summary.updatedAt);
    assert.equal(select.mock.callCount(), 0);
  });

  it('holds nothing for a persona with nothing stored', () => {
    assert.deepEqual(cookies.summary('p-never'), { cookies: 0, sites: [], updatedAt: null });
  });

  it('is stored sealed: no site is held in the clear', async () => {
    await cookies.use('p-sealed', () => cookies.mergeDump('p-sealed', [cookie('a', 'private-site.test')]));
    await cookies.drain();
    const [row] = await getConnection().select(SUMMARIES, { id: 'p-sealed' });
    assert.doesNotMatch(JSON.stringify(row), /private-site|secret-value/);
  });

  it('survives a restart', async () => {
    await cookies.use('p-restart', () => cookies.mergeDump('p-restart', [cookie('a')]));
    await cookies.drain();
    await cookies.restore();
    assert.equal(cookies.summary('p-restart').cookies, 1);
  });

  it('goes with a cleared persona, from memory and from storage', async () => {
    await cookies.use('p-cleared', () => cookies.mergeDump('p-cleared', [cookie('a')]));
    await cookies.drain();
    cookies.clear('p-cleared');
    await cookies.drain();
    assert.equal(cookies.summary('p-cleared').cookies, 0);
    assert.deepEqual(await getConnection().select(SUMMARIES, { id: 'p-cleared' }), []);
  });
});

describe('a deployment from before summaries', () => {
  it('builds them from the stored states, without loading anyone', async () => {
    await forgetBuilt();
    await getConnection().upsert(LOGINS, [oldRow('p-old', [cookie('a'), cookie('b', 'b.com')])]);
    await bootAndBuild();
    assert.deepEqual(cookies.summary('p-old'), {
      cookies: 2,
      sites: ['a.com', 'b.com', 'c.com'],
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    assert.equal(cookies.isLoaded('p-old'), false);
  });

  it('walks every stored state, more than one page of them', async () => {
    await forgetBuilt();
    const ids = Array.from({ length: LOGIN_BACKFILL_PAGE * 2 + 1 }, (_, i) => `p-page-${String(i).padStart(3, '0')}`);
    await getConnection().upsert(
      LOGINS,
      ids.map((id) => oldRow(id, [cookie('a')])),
    );
    await bootAndBuild();
    assert.deepEqual(
      ids.map((id) => cookies.summary(id).cookies),
      ids.map(() => 1),
    );
  });

  it('builds them once: the next boot does not read the login table', async () => {
    await bootAndBuild();
    const select = mock.method(getConnection(), 'select');
    await bootAndBuild();
    assert.equal(loginReads(select), 0);
  });

  it('skips a state it cannot open, and still summarises the rest', async () => {
    await forgetBuilt();
    const broken = { id: 'p-broken', value: 'not-sealed', updated_at: new Date().toISOString() };
    await getConnection().upsert(LOGINS, [broken, oldRow('p-fine', [cookie('a')])]);
    mock.method(console, 'error', () => {});
    await bootAndBuild();
    assert.deepEqual([cookies.summary('p-broken').cookies, cookies.summary('p-fine').cookies], [0, 1]);
  });

  it('counts only cookies that are valid and unexpired', async () => {
    await forgetBuilt();
    const stale = { ...cookie('old'), expirationDate: 1 };
    await getConnection().upsert(LOGINS, [oldRow('p-stale', [cookie('a'), stale, { name: 'bad' }])]);
    await bootAndBuild();
    assert.equal(cookies.summary('p-stale').cookies, 1);
  });
});

describe('the first build', () => {
  it('runs behind the server: boot does not wait for it', async () => {
    await forgetBuilt();
    await getConnection().upsert(LOGINS, [oldRow('p-behind', [cookie('a')])]);
    const db = getConnection();
    const real = db.select.bind(db);
    let answer!: () => void;
    const held = new Promise<void>((go) => (answer = go));
    mock.method(db, 'select', async (...args: Parameters<typeof real>) => {
      if (args[0] === LOGINS) await held;
      return real(...args);
    });
    await cookies.restore();
    assert.equal(cookies.summary('p-behind').cookies, 0, 'not built yet, and boot has returned');
    answer();
    await cookies.summariesBuilt();
    assert.equal(cookies.summary('p-behind').cookies, 1);
  });

  /** Stored states from before summaries, one more than a page of them. */
  async function twoPages(prefix: string) {
    await forgetBuilt();
    await getConnection().delete(LOGINS, {});
    const ids = Array.from({ length: LOGIN_BACKFILL_PAGE + 1 }, (_, i) => `${prefix}-${String(i).padStart(3, '0')}`);
    await getConnection().upsert(
      LOGINS,
      ids.map((id) => oldRow(id, [cookie('a')])),
    );
    return ids;
  }

  /** Makes the read of the second page fail once, as when storage is briefly down; answers the reads made. */
  function failSecondPageOnce() {
    const db = getConnection();
    const real = db.select.bind(db);
    const pages: unknown[] = [];
    mock.method(db, 'select', async (...args: Parameters<typeof real>) => {
      if (args[0] === LOGINS && !('id' in (args[1] ?? {}) && typeof args[1]?.id === 'string')) pages.push(args[1]);
      if (pages.length === 2 && args[0] === LOGINS) throw new Error('storage down');
      return real(...args);
    });
    return pages;
  }

  /** Lets the build run as far as it can without the retry timer. */
  const idle = async () => {
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
  };

  it('tries again by itself after a failure, from where it stopped, without a restart', async () => {
    const ids = await twoPages('p-retry');
    const pages = failSecondPageOnce();
    mock.method(console, 'error', () => {});
    mock.timers.enable({ apis: ['setTimeout'] });
    await cookies.restore();
    await idle();
    assert.deepEqual([cookies.summary(ids[0]).cookies, cookies.summary(ids.at(-1)!).cookies], [1, 0], 'stopped');
    mock.timers.tick(LOGIN_BACKFILL_RETRY_MS);
    await cookies.summariesBuilt();
    mock.timers.reset();
    assert.equal(cookies.summary(ids.at(-1)!).cookies, 1);
    assert.deepEqual(pages[0], {}, 'only the first try starts from the beginning');
    assert.equal(pages.filter((where) => !Object.keys(where as object).length).length, 1);
  });

  it('a page whose summaries could not be stored is built again, so none of its personas is left without one', async () => {
    const ids = await twoPages('p-unstored');
    const db = getConnection();
    const real = db.upsert.bind(db);
    let failed = false;
    // The first write of summaries fails, as when storage drops mid-build.
    mock.method(db, 'upsert', async (...args: Parameters<typeof real>) => {
      const summaries = args[0] === SUMMARIES && args[1].some((row) => row.id !== '#built');
      if (summaries && !failed) throw ((failed = true), new Error('storage down'));
      return real(...args);
    });
    mock.method(console, 'error', () => {});
    mock.timers.enable({ apis: ['setTimeout'] });
    await cookies.restore();
    await idle();
    mock.timers.tick(LOGIN_BACKFILL_RETRY_MS);
    await cookies.summariesBuilt();
    mock.timers.reset();
    mock.restoreAll();
    const stored = (await db.select(SUMMARIES)).map((row) => row.id);
    assert.deepEqual(
      ids.filter((id) => !stored.includes(id)),
      [],
      'every persona has a stored summary',
    );
    assert.equal(cookies.summary(ids[0]).cookies, 1);
  });

  it('writes no summary for a persona erased while its page was being built', async () => {
    const ids = await twoPages('p-erased-mid');
    const [early, late] = [ids[0], ids.at(-1)!];
    const db = getConnection();
    const real = db.upsert.bind(db);
    let erased = false;
    // While the first page's summaries are being written, one persona on it and one not yet reached are erased.
    mock.method(db, 'upsert', async (...args: Parameters<typeof real>) => {
      const firstWrite = args[0] === SUMMARIES && !erased && args[1].some((row) => row.id === early);
      if (firstWrite) void ((erased = true), cookies.erase([early, late]));
      return real(...args);
    });
    await bootAndBuild();
    await cookies.drain();
    mock.restoreAll();
    const stored = (await db.select(SUMMARIES)).map((row) => row.id);
    assert.deepEqual([stored.includes(early), stored.includes(late)], [false, false]);
    assert.deepEqual([cookies.summary(early).cookies, cookies.summary(late).cookies], [0, 0]);
    assert.equal(cookies.summary(ids[1]).cookies, 1, 'the rest of the page is still summarised');
  });

  it('carries on after a restart from where a stopped build got to, rather than starting over', async () => {
    const ids = await twoPages('p-resume');
    await bootAndBuild();
    // As a server killed after its first page left it: the mark says where it got to, and that it was not done.
    const [mark] = await getConnection().select(SUMMARIES, { id: '#built' });
    await getConnection().delete(SUMMARIES, {});
    const { sealText: seal } = await import('../../../../src/platform/secrets.ts');
    const stopped = seal('login-summary:#built', { after: ids[LOGIN_BACKFILL_PAGE - 1], done: false });
    await getConnection().upsert(SUMMARIES, [{ ...mark, value: stopped }]);
    const select = mock.method(getConnection(), 'select');
    await bootAndBuild();
    assert.equal(cookies.summary(ids.at(-1)!).cookies, 1);
    const fromStart = select.mock.calls.filter((c) => c.arguments[0] === LOGINS && !Object.keys(c.arguments[1]).length);
    assert.equal(fromStart.length, 0, 'the first page is not read again');
  });

  it('a second boot call while the build runs does not start another beside it', async () => {
    const ids = await twoPages('p-single');
    const select = mock.method(getConnection(), 'select');
    await Promise.all([cookies.restore(), cookies.restore()]);
    await cookies.summariesBuilt();
    const fromStart = select.mock.calls.filter((c) => c.arguments[0] === LOGINS && !Object.keys(c.arguments[1]).length);
    assert.deepEqual([fromStart.length, cookies.summary(ids[0]).cookies], [1, 1]);
  });

  it('skips a stored summary it cannot open, and still boots', async () => {
    await getConnection().upsert(SUMMARIES, [
      { id: 'p-bad-summary', value: 'not-sealed', updated_at: new Date().toISOString() },
    ]);
    mock.method(console, 'error', () => {});
    await bootAndBuild();
    assert.equal(cookies.summary('p-bad-summary').cookies, 0);
  });

  it('leaves out a stored origin that does not parse, rather than failing', async () => {
    await forgetBuilt();
    const row = {
      id: 'p-bad-origin',
      value: sealText('login:p-bad-origin', {
        cookies: [],
        origins: { 'not a url': { k: '1' }, 'https://ok.test': { k: '1' } },
      }),
      updated_at: new Date().toISOString(),
    };
    await getConnection().upsert(LOGINS, [row]);
    await bootAndBuild();
    assert.deepEqual(cookies.summary('p-bad-origin').sites, ['ok.test']);
  });
});
