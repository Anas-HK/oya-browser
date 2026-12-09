/** Build and verify a portable npm archive using the explicit package allowlist. */
import { mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
/** npm pack works on Windows, macOS and Linux without external archive tooling. */
await mkdir(new URL('../dist/', import.meta.url), { recursive: true });
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const result = spawnSync(npm, ['pack', '--json', '--ignore-scripts', '--pack-destination', 'dist'], {
  encoding: 'utf8',
  shell: process.platform === 'win32',
});
if (result.error) throw result.error;
if (result.status) throw new Error(result.stderr || 'Package creation failed');
const [artifact] = JSON.parse(result.stdout) as { filename: string; files: { path: string }[] }[];
const paths = artifact.files.map((file) => file.path);
if (!paths.includes('npm-shrinkwrap.json')) throw new Error('Portable package is missing its dependency lock');
if (paths.some((path) => path === '.env' || path.startsWith('test-results/') || path.startsWith('node_modules/')))
  throw new Error('Package contains local state');
console.log(`dist/${artifact.filename}: ${paths.length} verified files`);
