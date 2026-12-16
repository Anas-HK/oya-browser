/** Reads of one reply share a browser; nothing else does, and it always stops. */
import assert from 'node:assert/strict';
import { it, mock } from 'node:test';
import { SharedBrowsers } from '../../../../src/modules/assistants/shared-browser.ts';

/** Steps over a fake browser that count starts and stops. */
function steps(use: (browser: string) => Promise<unknown> = async (b) => b, start = async () => 'browser') {
  return { start: mock.fn(start), use, stop: mock.fn(async () => {}) };
}

it('starts one browser for reads that run together and stops it once, after the last', async () => {
  const shared = new SharedBrowsers();
  let finish: (v: unknown) => void;
  const slow = new Promise((r) => (finish = r));
  const s = steps();
  const first = shared.using('turn', { ...s, use: () => slow });
  await shared.using('turn', s);
  assert.equal(s.stop.mock.callCount(), 0);
  finish!('done');
  await first;
  assert.equal(s.start.mock.callCount(), 1);
  assert.equal(s.stop.mock.callCount(), 1);
});

it('never shares a browser between two turns', async () => {
  const shared = new SharedBrowsers();
  const s = steps();
  await Promise.all([shared.using('turn-a', s), shared.using('turn-b', s)]);
  assert.equal(s.start.mock.callCount(), 2);
});

it('keeps the browser for the other read when one fails', async () => {
  const shared = new SharedBrowsers();
  const s = steps();
  const bad = shared.using('turn', { ...s, use: () => Promise.reject(Error('page')) });
  const good = shared.using('turn', s);
  await assert.rejects(bad, /page/);
  assert.equal(await good, 'browser');
  assert.equal(s.stop.mock.callCount(), 1);
});

it('fails every waiting read when the browser cannot start, and starts afresh next time', async () => {
  const shared = new SharedBrowsers();
  const broken = steps(undefined, () => Promise.reject(Error('no browser')));
  const both = await Promise.allSettled([shared.using('turn', broken), shared.using('turn', broken)]);
  assert.deepEqual(
    both.map((r) => r.status),
    ['rejected', 'rejected'],
  );
  assert.equal(broken.stop.mock.callCount(), 0);
  assert.equal(await shared.using('turn', steps()), 'browser');
});
