/** Filesystem repository for prompts and run-generated artifacts. */
import type { RunData } from '@oya-ai/browser';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSON_INDENT } from '../core/constants.ts';
import type { Portal } from '../types/index.ts';
/** Artifacts are excluded from source packages and Docker layers. */
const output = process.env.PORTAL_RESULTS_DIR
  ? pathToFileURL(resolve(process.env.PORTAL_RESULTS_DIR) + '/')
  : new URL('../../test-results/', import.meta.url);
/** Read the editable prompt used to discover the workflow in the browser. */
export function promptText(): Promise<string> {
  return readFile(new URL('../../automation/prompts/authorize.txt', import.meta.url), 'utf8');
}
/** Load scenario data without supplying predetermined browser steps. */
export async function scenario(portal: Portal): Promise<RunData> {
  const cases = JSON.parse(await readFile(new URL('../../automation/cases.json', import.meta.url), 'utf8')) as {
    id: string;
    data: RunData;
  }[];
  const found = cases.find((item) => item.id === `mock-${portal}`);
  if (!found) throw new Error('Missing fixture scenario');
  const { task: _task, ...data } = found.data;
  return data;
}
/** Persist only artifacts created by an actual run, keeping results out of source control. */
export async function saveArtifact(name: string, value: unknown): Promise<void> {
  if (!/^[a-z0-9_-]+$/i.test(name)) throw new Error('Invalid artifact name');
  await mkdir(output, { recursive: true });
  await writeFile(new URL(`${name}.json`, output), JSON.stringify(value, null, JSON_INDENT) + '\n');
}
/** Refuse replay until this installation has learned and saved a workflow. */
export async function savedPlaybook(portal: Portal): Promise<string> {
  const artifact = JSON.parse(await readFile(new URL(`${portal}-playbook.json`, output), 'utf8')) as { name?: unknown };
  if (typeof artifact.name !== 'string') throw new Error('Run the prompt before replaying');
  return artifact.name;
}
