/**
 * BU Bench V1 (browser-use/benchmark, 100 tasks), from the fork at ~/Dev/oya/bu-benchmark.
 * The task file is Fernet-encrypted to keep it out of crawlers and training data;
 * it is decrypted here in memory, the way run_eval.py load_tasks() does, and never
 * written to disk (the split file holds ids only). Graded by the ported judge.py.
 */
import { readFileSync } from 'node:fs';
import { createHash, createHmac, createDecipheriv, timingSafeEqual } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { buJudge } from '../graders/bu-judge.mjs';

const TASKS_FILE = process.env.BU_BENCH_FILE || join(homedir(), 'Dev/oya/bu-benchmark/BU_Bench_V1.enc');
/** Fernet token layout: version (1) | timestamp (8) | IV (16) | ciphertext | HMAC-SHA256 (32). */
const IV_AT = 9;
const CT_AT = 25;
const MAC_LEN = 32;

/** Decrypts a Fernet token with a raw 32-byte key (signing half, then encryption half). */
function fernetDecrypt(token, key) {
  const raw = Buffer.from(token, 'base64url');
  const mac = raw.subarray(raw.length - MAC_LEN);
  const signed = raw.subarray(0, raw.length - MAC_LEN);
  if (!timingSafeEqual(createHmac('sha256', key.subarray(0, 16)).update(signed).digest(), mac))
    throw new Error('BU Bench task file failed its HMAC check');
  const decipher = createDecipheriv('aes-128-cbc', key.subarray(16), raw.subarray(IV_AT, CT_AT));
  return Buffer.concat([decipher.update(raw.subarray(CT_AT, raw.length - MAC_LEN)), decipher.final()]).toString();
}

export const name = 'bu-bench';

/** The 100 tasks: the key is sha256("BU_Bench_V1"), the file is base64 of the token. */
export async function load() {
  const key = createHash('sha256').update('BU_Bench_V1').digest();
  const token = Buffer.from(readFileSync(TASKS_FILE, 'utf8'), 'base64').toString();
  return JSON.parse(fernetDecrypt(token, key)).map((t) => ({
    id: t.task_id,
    website: null,
    task: t.confirmed_task,
    reference: t.answer ?? null,
    category: t.category,
  }));
}

/** BU tasks name their own sites; the agent starts blank, as browser-use's does. */
export const startUrl = () => null;
export const prompt = (task) => task.task;

/** judge.py. */
export const grade = ({ judge }, traj, dir) => buJudge(judge, traj, dir);
