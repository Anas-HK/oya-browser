/**
 * Record tables: sealed values by id, stored through the configured driver,
 * replaced by id and removed by id.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ownDataDir } from '../../support/data-dir.ts';

ownDataDir('oya-storage-records-');
const { RecordTable, getConnection } = await import('../../../../src/platform/storage/index.ts');

describe('RecordTable', () => {
  it('stores records, replaces one by id, and loads them all', async () => {
    const table = new RecordTable('mfa_factors');
    await table.put([
      ['a', 'sealed-1'],
      ['b', 'sealed-2'],
    ]);
    await table.put([['a', 'sealed-3']]);
    assert.deepEqual([...(await table.load())].sort(), [
      ['a', 'sealed-3'],
      ['b', 'sealed-2'],
    ]);
  });

  it('removes only the given ids', async () => {
    const table = new RecordTable('persona_credentials');
    await table.put([
      ['p|a.com', 'x'],
      ['p|b.com', 'y'],
    ]);
    await table.remove(['p|a.com']);
    assert.deepEqual([...(await table.load()).keys()], ['p|b.com']);
  });

  it('reads one record by id, and nothing for an id that is not stored', async () => {
    const table = new RecordTable('persona_login_summaries');
    await table.put([['one', 'sealed-one']]);
    assert.deepEqual([await table.get('one'), await table.get('missing')], ['sealed-one', undefined]);
  });

  it('walks a table a page at a time, in id order, each record once', async () => {
    const table = new RecordTable('mfa_factors');
    await getConnection().delete('mfa_factors', {});
    await table.put([
      ['c', '3'],
      ['a', '1'],
      ['e', '5'],
      ['b', '2'],
      ['d', '4'],
    ]);
    const first = await table.page('', 2);
    const second = await table.page('b', 2);
    const last = await table.page('d', 2);
    assert.deepEqual(
      [first, second, last, await table.page('e', 2)],
      [
        [
          ['a', '1'],
          ['b', '2'],
        ],
        [
          ['c', '3'],
          ['d', '4'],
        ],
        [['e', '5']],
        [],
      ],
    );
  });

  it('writes nothing for no records', async () => {
    const table = new RecordTable('persona_logins');
    await table.put([]);
    assert.equal((await table.load()).size, 0);
  });
});
