#!/usr/bin/env node
/**
 * `npx oya-cp-demo [command]`: copies the demo into ./oya-cp-demo (once per version, so your
 * client/.env and installs survive), then runs scripts/demo.sh there with the same arguments.
 */
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import console from 'node:console';

const source = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'));
const MARKER = '.oya-cp-demo-version';
const here = existsSync(MARKER) ? process.cwd() : resolve(process.env.OYA_CP_DEMO_DIR || 'oya-cp-demo');

if (process.platform === 'win32') {
  console.error('oya-cp-demo needs macOS or Linux (or WSL on Windows).');
  process.exit(1);
}
const installed = existsSync(join(here, MARKER)) ? readFileSync(join(here, MARKER), 'utf8').trim() : '';
if (installed !== version) {
  // ponytail: an upgrade overwrites the shipped files (prompt.txt, cases.ts); .env and logs are kept.
  cpSync(source, here, { recursive: true, filter: (path) => !/(^|\/)(node_modules|\.env)$/.test(path) });
  writeFileSync(join(here, MARKER), `${version}\n`);
  console.log(`oya-cp-demo ${version} is in ${here}`);
}
const { status } = spawnSync('bash', ['scripts/demo.sh', ...process.argv.slice(2)], { cwd: here, stdio: 'inherit' });
process.exit(status ?? 1);
