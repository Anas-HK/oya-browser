/** Run clipboard permission checks in branded Oya with a disposable profile. */
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { developmentExecutable } from '../../src/dev/launch.ts';

const profile = await mkdtemp(join(tmpdir(), 'oya-desktop-clipboard-'));
const fixture = fileURLToPath(new URL('./desktop-clipboard-electron.cjs', import.meta.url));
try {
  const child = spawnSync(developmentExecutable(), [fixture], {
    stdio: 'inherit',
    env: { ...process.env, OYA_CLIPBOARD_PROFILE: profile },
    timeout: 30000,
  });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
} finally {
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
