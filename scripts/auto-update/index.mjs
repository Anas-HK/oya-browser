/** Host-side automatic updates. No daemon, public API or additional permissions inside Oya. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { inspect, layout, deploy, ready, nextSlot } from './compose.mjs';
import { advance, canAdvance, clean, compare, target } from './release.mjs';
import { enabled, schedule, when } from './schedule.mjs';
import { exclusive, file, reason, requireOK, save, storage } from './host.mjs';
import { SHA, STABLE, WARNING } from './constants.mjs';

const USAGE = 'Use ./update.sh auto enable|status|run|disable';
const RETRY = 'Retry with ./update.sh auto run.';
const action = process.argv[2];

/** Treat corrupt state as a recovery problem, never as evidence that a release succeeded. */
function previous(path) {
  const value = existsSync(path) ? JSON.parse(file(path)) : {};
  const p = value.pending;
  requireOK(
    !p || (STABLE.test(p.tag) && SHA.test(p.sha) && STABLE.test(p.from) && p.layout),
    'Invalid pending update. Check .git/oya-auto/state.json.',
  );
  return value;
}

/** Status works without Docker and never prints raw files, host commands or secrets. */
async function status(dir) {
  const state = previous(join(dir, 'state.json'));
  const active = await enabled();
  console.log('Layout · ' + layout().name);
  console.log('Daily updates · ' + (active ? 'Enabled' : 'Disabled') + ' · ' + when());
  console.log('Last attempt · ' + (state.at ? state.at + ' · ' + state.result : 'Never run'));
  console.log('Last verified version · ' + (state.verified || 'None'));
  if (state.pending) console.log('Pending · ' + state.pending.tag);
  console.log(
    state.pending || state.failed ? RETRY : active ? 'Next check · ' + when() : 'Enable with ./update.sh auto enable.',
  );
}

/** Scheduling is explicit. Check the running installation first without modifying Git or Docker. */
async function enable(dir) {
  console.log(WARNING);
  await clean();
  const stack = layout();
  await inspect(stack);
  await schedule(dir, true);
  console.log('Daily updates enabled for ' + stack.name + ' at ' + when() + '.');
}

/** Disable only scheduling, even if the deployment is now broken. */
async function disable(dir) {
  await schedule(dir, false);
  console.log('Daily updates disabled. Running services are unchanged.');
}

/** Capture the exact commit, source version and layout before touching Git or Docker. */
async function update(state, record) {
  await clean();
  const stack = layout();
  let pending = state.pending;
  requireOK(
    !pending || pending.layout === stack.service,
    'Pending update belongs to a different Docker layout. Restore the original configuration.',
  );
  const current = await inspect(stack, !!pending && action === 'run');
  const from = current.tag ?? pending.from;
  // A manual recovery may have advanced either the checkout or the running service.
  if (pending && (compare(from, pending.tag) > 0 || !(await canAdvance(pending.sha)))) {
    delete state.pending;
    pending = undefined;
    record();
  }
  const release = await target(pending);
  console.log('Target · ' + release.tag + ' · ' + stack.name);
  const order = compare(release.tag, from);
  if (order < 0 || !(await canAdvance(release.sha))) return 'Skipping older release';
  if (order === 0 && !pending) {
    await ready(stack, release.tag);
    state.verified = release.tag;
    return 'Already current';
  }
  state.pending = { ...release, layout: stack.service, from, slot: nextSlot(current.env, pending) };
  record();
  await advance(release.sha);
  await deploy(stack, state.pending, current);
  state.verified = release.tag;
  delete state.pending;
  return 'Verified ' + release.tag;
}

/** Preserve the last verified release until the updated service proves ready. */
async function run(dir) {
  console.log(WARNING);
  const path = join(dir, 'state.json');
  const state = previous(path);
  const record = () => save(path, JSON.stringify(state) + '\n');
  Object.assign(state, { at: new Date().toISOString(), result: 'In progress', failed: true });
  record();
  try {
    console.log('Checking installation and published releases');
    state.result = await update(state, record);
    state.failed = false;
    record();
    console.log(state.result);
  } catch (error) {
    state.result = reason(error);
    record();
    throw error;
  }
}

/** A queued cron job after disable must not change the stack. */
async function scheduled(dir) {
  if (await enabled()) await run(dir);
}

/** Access to state and the checkout is serialized for every mutation. */
async function main() {
  const actions = { enable, disable, run, scheduled, status };
  requireOK(process.argv.length === 3 && Object.hasOwn(actions, action), USAGE);
  requireOK(Number(process.versions.node.split('.')[0]) >= 20, 'Automatic updates require Node 20 or newer.');
  if (action === 'status') return status(storage());
  await exclusive(() => actions[action](storage()));
}
main().catch((error) => {
  console.error(reason(error));
  process.exitCode = 1;
});
