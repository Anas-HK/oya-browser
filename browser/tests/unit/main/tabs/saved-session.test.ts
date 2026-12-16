/** Corruption, compatibility and resource bounds on the public session-file decoder. */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readSession } from '../../../../src/main/tabs/saved-session.ts';
import { RESTORED_TABS_MAX } from '../../../../src/main/tabs/constants.ts';

const partition = 'persist:work';
const one = 'https://one.test/';
const two = 'https://two.test/';

it('skips damaged windows and remaps pins and selection by the original indices', () => {
  const strip = { urls: [null, one, 'javascript:alert(1)', two, two, 'https://'], active: 4, pinned: 3 };
  const windows = [null, { urls: 'invalid' }, { urls: ['file:///test'] }, strip, { urls: [one] }];
  const groups = readSession({ partition, windows, focused: 2 } as any, partition);
  assert.deepEqual(groups, [
    { urls: [one, two, two], active: 2, pinned: 1 },
    { urls: [one], active: 0, pinned: 0 },
  ]);
});

it('reserves space for the focused group and bounds the total across all windows', () => {
  const full = { urls: Array(RESTORED_TABS_MAX).fill(one), active: RESTORED_TABS_MAX - 1 };
  const last = { urls: [two], active: 0 };
  const groups = readSession({ partition, windows: [full, full, last], focused: 2 }, partition);
  assert.deepEqual(
    groups.map(({ urls }) => urls.length),
    [1, RESTORED_TABS_MAX - 1],
  );
  assert.equal(groups[0].urls[0], two);
  assert.equal(groups[1].active, 0);
});

it('a corrupt focused index leaves eligible windows in file order', () => {
  const windows = [one, two].map((url) => ({ urls: [url], active: 0 }));
  assert.deepEqual(
    readSession({ partition, windows, focused: -1 }, partition).map((s) => s.urls),
    [[one], [two]],
  );
});

it('grouped data never crosses a partition or trusts a malformed windows field', () => {
  const saved = { partition, windows: [{ urls: [one], active: 0 }], focused: 0 };
  assert.deepEqual(readSession(saved, 'persist:other'), []);
  assert.deepEqual(readSession({ ...saved, windows: null } as any, partition), []);
});
