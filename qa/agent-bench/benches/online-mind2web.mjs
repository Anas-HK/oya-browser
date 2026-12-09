/**
 * Online-Mind2Web (osunlp/Online-Mind2Web, 300 live-web tasks), graded by WebJudge.
 *
 * Task source, first that works, cached in data/online-mind2web.json:
 *   1. the Hugging Face dataset file (gated: needs HF_TOKEN with access accepted),
 *      which carries each task's start website and level;
 *   2. the public GitHub copy of the same 300 tasks (Online-Mind2Web repo,
 *      data/evaluation_results/online_mind2web_evaluation_results/human_label.json),
 *      which has no website: the agent then starts on a blank page and finds the site.
 * The report shows which source a run used.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webJudge } from '../graders/webjudge.mjs';

const DATA = join(dirname(fileURLToPath(import.meta.url)), '../data');
const CACHE = join(DATA, 'online-mind2web.json');
const HF_URL = 'https://huggingface.co/datasets/osunlp/Online-Mind2Web/resolve/main/Online_Mind2Web.json';
const GH_URL =
  'https://raw.githubusercontent.com/OSU-NLP-Group/Online-Mind2Web/main/data/evaluation_results/online_mind2web_evaluation_results/human_label.json';

/** The raw task list and where it came from. */
async function download() {
  if (process.env.HF_TOKEN) {
    const res = await fetch(HF_URL, { headers: { authorization: `Bearer ${process.env.HF_TOKEN}` } });
    if (res.ok) return { source: 'huggingface', rows: await res.json() };
    console.warn(`[online-mind2web] Hugging Face answered ${res.status}; using the GitHub copy (no websites)`);
  }
  const res = await fetch(GH_URL);
  if (!res.ok) throw new Error(`GitHub task list: ${res.status}`);
  return { source: 'github-human-label', rows: await res.json() };
}

export const name = 'online-mind2web';

/** The 300 tasks in the shared shape. */
export async function load() {
  if (!existsSync(CACHE)) {
    const { source, rows } = await download();
    const tasks = rows.map((r) => ({
      id: r.task_id,
      website: r.website || null,
      task: r.confirmed_task,
      level: r.level || null,
      source,
    }));
    mkdirSync(DATA, { recursive: true });
    writeFileSync(CACHE, JSON.stringify(tasks, null, 1));
  }
  return JSON.parse(readFileSync(CACHE, 'utf8'));
}

/** Online-Mind2Web agents start on the task's website. */
export const startUrl = (task) => task.website;

/** The task as given, like every Online-Mind2Web agent gets it. */
export const prompt = (task) => task.task;

/** WebJudge. */
export const grade = ({ judge }, traj, dir) => webJudge(judge, traj, dir);
