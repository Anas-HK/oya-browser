/**
 * The fixed train / held-out split. A task is in train when the salted SHA-256 of
 * its benchmark and id falls in the first TRAIN_FRACTION of the hash space, so the
 * split is the same on every machine and never moves when tasks are added.
 * The ids are also written to splits/<bench>.json, which is what runs read:
 * a split once written is the split, even if the dataset changes later.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TRAIN_FRACTION, SPLIT_SALT } from '../constants.mjs';

const SPLITS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../splits');
const HASH_SPACE = 2 ** 32;

/** Whether a task falls in train. */
export function isTrain(bench, id) {
  const h = createHash('sha256').update(`${SPLIT_SALT}:${bench}:${id}`).digest();
  return h.readUInt32BE(0) / HASH_SPACE < TRAIN_FRACTION;
}

/** The stored split for a benchmark, written from `tasks` the first time. */
export function splitOf(bench, tasks) {
  const file = join(SPLITS_DIR, `${bench}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  const ids = tasks.map((t) => t.id).sort();
  const split = { salt: SPLIT_SALT, trainFraction: TRAIN_FRACTION, train: [], heldout: [] };
  for (const id of ids) split[isTrain(bench, id) ? 'train' : 'heldout'].push(id);
  mkdirSync(SPLITS_DIR, { recursive: true });
  writeFileSync(file, JSON.stringify(split, null, 1) + '\n');
  return split;
}

/** The tasks of one split ('train', 'heldout' or 'all'), in the split file's order. */
export function tasksIn(bench, tasks, which) {
  if (which === 'all') return tasks;
  const split = splitOf(bench, tasks);
  if (!split[which]) throw new Error(`Unknown split "${which}" (train, heldout, all)`);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  return split[which].map((id) => byId.get(id)).filter(Boolean);
}
