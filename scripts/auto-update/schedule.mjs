/** Manage only this checkout's daily job, without sourcing scheduler or deployment settings. */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BIN_PATH, CRON, DIRECTORY, HOUR } from './constants.mjs';
import { command, requireOK, save } from './host.mjs';

const CRON_ERROR = 'Cannot manage the user crontab. Check cron installation and permissions.';
const MODULES = ['index', 'schedule', 'host', 'constants', 'release', 'compose'];

/** Hash the canonical checkout path so several installs do not share a schedule. */
function marker() {
  return '# oya-auto-update-' + createHash('sha256').update(process.cwd()).digest('hex');
}

/** Cron treats percent as input even inside quotes. Refuse it and line breaks entirely. */
function quote(path) {
  requireOK(!/[\r\n%]/.test(path), 'Move the installation to a path without percent signs or line breaks.');
  return "'" + path.replaceAll("'", "'\\''") + "'";
}

/** Scheduled updates execute a private snapshot, so a later dirty checkout cannot replace the updater itself. */
function snapshot(directory) {
  const runner = join(process.cwd(), directory, 'runner');
  mkdirSync(runner, { recursive: true, mode: DIRECTORY });
  for (const name of MODULES) save(join(runner, name + '.mjs'), readFileSync(new URL(name + '.mjs', import.meta.url)));
  return join(runner, 'index.mjs');
}

/** Fail on crontab access errors rather than replacing unreadable unrelated jobs. */
async function table() {
  return command('crontab', ['-l'], CRON_ERROR, { emptyCron: true });
}

/** Other jobs, comments and environment declarations always retain their original order. */
function ours(line) {
  return line.startsWith(CRON + ' ') && line.endsWith(' ' + marker());
}

/** Read actual scheduler membership rather than a stale local enabled flag. */
export async function enabled() {
  return (await table()).split('\n').some(ours);
}

/** Avoid silently clobbering another editor's changes between inspection and installation. */
export async function schedule(directory, on) {
  const before = await table();
  requireOK(
    !on || !/^\s*CRON_TZ\s*=/m.test(before),
    'The crontab overrides the time zone. Remove CRON_TZ before enabling.',
  );
  const job = on ? entry(snapshot(directory)) : '';
  const kept = before
    .split('\n')
    .filter((line) => !ours(line))
    .join('\n');
  const after = on ? kept + (kept && !kept.endsWith('\n') ? '\n' : '') + job + '\n' : kept;
  if (after === before) return;
  requireOK((await table()) === before, 'Crontab changed. Retry the command.');
  await command('crontab', ['-'], CRON_ERROR, { input: after });
}

/** Use the same node executable even for an installer using a user-local Node distribution. */
function entry(script) {
  return (
    CRON +
    ' cd ' +
    quote(process.cwd()) +
    ' && /usr/bin/env -i HOME=' +
    quote(process.env.HOME) +
    ' PATH=' +
    quote(BIN_PATH + ':' + join(process.env.HOME, '.docker/bin')) +
    ' ' +
    quote(process.execPath) +
    ' ' +
    quote(script) +
    ' scheduled ' +
    marker()
  );
}

/** Cron follows the host's local clock, including daylight saving changes. */
export function when() {
  return HOUR + ' host time (' + Intl.DateTimeFormat().resolvedOptions().timeZone + ')';
}
