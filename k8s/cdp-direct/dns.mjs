/** Use the existing locked DNS state. Plans, credentials and private addresses never reach the workflow log. */
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { COMMAND_TIMEOUT, HOST, WORKER } from './limits.mjs';

const execute = promisify(execFile);
const ROOT = 'deployments/hosted-worker-dns';

/** Refuse unrelated updates, imports or deletes even if the remote state or provider has drifted. */
export function checkPlan(plan, ip, zone) {
  const expected = new Map([
    ['cloudflare_dns_record.worker[0]', WORKER],
    ['cloudflare_dns_record.cdp[0]', HOST],
  ]);
  for (const { address, change } of plan.resource_changes) {
    const name = expected.get(address);
    if (!name || change.importing || change.actions.length !== 1) throw Error();
    const action = change.actions[0];
    if (action !== 'no-op' && !(name === HOST && action === 'create')) throw Error();
    const record = change.after;
    if (
      record.name !== name ||
      record.content !== ip ||
      record.zone_id !== zone ||
      record.type !== 'A' ||
      record.proxied !== false
    )
      throw Error();
    expected.delete(address);
  }
  if (expected.size) throw Error();
}

/** Limit the provider environment to this protected operation. No credentials are passed on the command line. */
function environment({ shared, worker }, directory) {
  const { PATH, HOME, GOOGLE_APPLICATION_CREDENTIALS, CLOUDFLARE_API_TOKEN, TF_VAR_zone_id } = process.env;
  if (!CLOUDFLARE_API_TOKEN || !TF_VAR_zone_id || !process.env.TF_STATE_BUCKET) throw Error();
  return {
    PATH,
    HOME,
    GOOGLE_APPLICATION_CREDENTIALS,
    CLOUDFLARE_API_TOKEN,
    TF_VAR_zone_id,
    TF_DATA_DIR: directory,
    TF_IN_AUTOMATION: 'true',
    TF_INPUT: 'false',
    CHECKPOINT_DISABLE: '1',
    TF_VAR_enabled: 'true',
    TF_VAR_direct: 'true',
    TF_VAR_cdp_enabled: 'true',
    TF_VAR_ingress_ipv4: shared,
    TF_VAR_worker_ipv4: worker,
  };
}

/** A saved plan binds approval to the checked resource changes and fails on a stale state version. */
async function apply(directory, env, prepareListener) {
  const backend = join(directory, 'state.tfbackend');
  const plan = join(directory, 'cdp.tfplan');
  const options = { cwd: ROOT, env, timeout: COMMAND_TIMEOUT, killSignal: 'SIGKILL' };
  const run = (...args) => execute('terraform', args, options);
  await writeFile(backend, 'bucket = ' + JSON.stringify(process.env.TF_STATE_BUCKET), { mode: 0o600 });
  await run('init', '-lockfile=readonly', '-backend-config=' + backend);
  await run('plan', '-out=' + plan);
  checkPlan(JSON.parse((await run('show', '-json', plan)).stdout), env.TF_VAR_worker_ipv4, env.TF_VAR_zone_id);
  await prepareListener();
  await run('apply', plan);
}

/** Remove private inputs and state metadata on both success and error. */
export async function provision(addresses, prepareListener) {
  const directory = await mkdtemp(join(tmpdir(), 'cdp-stage-'));
  try {
    await apply(directory, environment(addresses, directory), prepareListener);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
