/** Private inputs for CLIs that must open a real path instead of reading their inherited descriptor. */
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PRIVATE_FILE_MODE } from './constants.ts';

/** Keep input out of argv and keep the path alive until the child exits, even on a rejected operation. */
export async function withPrivateFile<T>(contents: string, use: (path: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'oya-runtime-'));
  try {
    const file = join(dir, 'input');
    await writeFile(file, contents, { mode: PRIVATE_FILE_MODE, flag: 'wx' });
    return await use(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
