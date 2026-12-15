/**
 * Unit tests for the login store's save queue: changed personas are written
 * together, one write at a time; a failed write keeps them queued; and a
 * persona counts as unsaved until its write has landed.
 */
import { it, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { drain, markDirty, saveWith, unsaved } from '../../../../src/modules/personas/login-saves.ts';
import { LOGIN_SAVE_DELAY_MS } from '../../../../src/modules/personas/constants.ts';

/** A writer that records each batch, and hears what was written. */
function recording() {
  const batches: string[][] = [];
  const landed: string[][] = [];
  saveWith({ write: async (ids) => void batches.push(ids), written: (ids) => void landed.push(ids) });
  return { batches, landed };
}

afterEach(async () => {
  mock.timers.reset();
  mock.restoreAll();
  recording();
  await drain();
});

/** Lets a save started by the timer run to its end. */
const settled = () => new Promise((done) => setImmediate(done));

it('writes the personas that changed in one batch, and says which landed', async () => {
  const { batches, landed } = recording();
  markDirty('a');
  markDirty('b');
  markDirty('a');
  await drain();
  assert.deepEqual([batches, landed], [[['a', 'b']], [['a', 'b']]]);
});

it('writes nothing when nothing changed', async () => {
  const { batches } = recording();
  await drain();
  assert.deepEqual(batches, []);
});

it('counts a persona as unsaved while queued and while its write is in flight, and saved after', async () => {
  let during = false;
  saveWith({ write: async () => void (during = unsaved('a')), written: () => {} });
  markDirty('a');
  assert.equal(unsaved('a'), true, 'queued');
  await drain();
  assert.deepEqual([during, unsaved('a')], [true, false]);
});

it('keeps the personas of a failed write queued and unsaved, and writes them on the next save', async () => {
  const landed: string[][] = [];
  saveWith({ write: () => Promise.reject(new Error('storage down')), written: (ids) => void landed.push(ids) });
  markDirty('a');
  await assert.rejects(drain(), /storage down/);
  assert.deepEqual([unsaved('a'), landed], [true, []]);
  const { batches } = recording();
  await drain();
  assert.deepEqual(batches, [['a']]);
});

it('writes a change made during a write in the write after it', async () => {
  const batches: string[][] = [];
  saveWith({
    write: async (ids) => {
      batches.push(ids);
      if (batches.length === 1) markDirty('b');
    },
    written: () => {},
  });
  markDirty('a');
  await drain();
  assert.deepEqual(batches, [['a'], ['b']]);
});

it('saves by itself half a second after the first change, with every change made by then', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { batches } = recording();
  markDirty('a');
  mock.timers.tick(LOGIN_SAVE_DELAY_MS - 1);
  markDirty('b');
  assert.deepEqual(batches, [], 'not before the delay');
  mock.timers.tick(1);
  await settled();
  assert.deepEqual(batches, [['a', 'b']]);
});

it('a save by the timer that fails is logged, and its personas stay queued', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const logged = mock.method(console, 'error', () => {});
  saveWith({ write: () => Promise.reject(new Error('storage down')), written: () => {} });
  markDirty('a');
  mock.timers.tick(LOGIN_SAVE_DELAY_MS);
  await settled();
  assert.match(String(logged.mock.calls[0].arguments[1]), /storage down/);
  assert.equal(unsaved('a'), true);
});

it('a drain during a write waits for it, then writes what it missed', async () => {
  const batches: string[][] = [];
  let finish!: () => void;
  const slow = new Promise<void>((done) => (finish = done));
  saveWith({ write: async (ids) => (batches.push(ids), batches.length === 1 ? slow : undefined), written: () => {} });
  markDirty('a');
  const first = drain();
  markDirty('b');
  const second = drain();
  finish();
  await Promise.all([first, second]);
  assert.deepEqual(batches, [['a'], ['b']]);
});
