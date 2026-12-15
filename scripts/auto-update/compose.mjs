/** Rebuild only the Oya service belonging to this checkout. Never restart the database, proxy or browsers. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { BUILD_MS, RESTART_MS, STABLE } from './constants.mjs';
import { command, file, requireOK, save } from './host.mjs';

const SQLITE = {
  name: 'SQLite quickstart',
  dir: '.',
  project: 'oya-browser',
  service: 'server',
  manifest: 'docker-compose.yml',
};
const POSTGRES = {
  name: 'Postgres and Caddy',
  dir: 'deployments/docker',
  project: 'oya',
  service: 'control-plane',
  manifest: 'compose.yaml',
};
const CHECK = 'Check the Docker daemon, Compose permissions and running Oya service.';
const CUSTOM = 'Custom deployment detected. Use the manual installer for this stack.';

/** Require exactly one supported installation even when another Compose project shares a host. */
export function layout() {
  const installed = [SQLITE, POSTGRES].filter((l) => existsSync(join(l.dir, '.env')));
  requireOK(installed.length === 1, 'Expected one Docker layout. Check .env and deployments/docker/.env.');
  const selected = installed[0];
  const dir = join(process.cwd(), selected.dir);
  return { ...selected, dir, config: join(dir, selected.manifest), env: join(dir, '.env') };
}

/** Parse only generated assignment lines. The updater never evaluates .env as shell. */
function value(text, name) {
  const assignment = new RegExp('^\\s*(?:export\\s+)?' + name + '\\s*=');
  const values = text.split(/\r?\n/).filter((line) => assignment.test(line));
  requireOK(
    values.every((line) => line.startsWith(name + '=')),
    CUSTOM,
  );
  requireOK(values.length <= 1, CUSTOM);
  return values[0]?.slice(name.length + 1) ?? '';
}

/** Check the deployed artifact. Plans and .env files alone cannot prove which build actually ran. */
async function sourceBuild(id) {
  const label = '{{index .Config.Labels "ai.oya.server-build"}}';
  const source = await command('docker', ['inspect', '--format', label, id], CHECK);
  requireOK(
    source.trim() === 'source',
    'Custom deployment or unmarked image. Redeploy from source with deployments/docker/deploy.sh first.',
  );
}

/** Support the generated layouts only. Keep every browser reference byte-for-byte. */
function settings(stack) {
  const text = file(stack.env);
  for (const key of ['API_KEYS', 'OYA_PROFILE_SECRET'])
    requireOK(
      /^[^#'"\s$]+$/.test(value(text, key)),
      'Missing or unsupported server credentials. Restore the generated .env before updating.',
    );
  requireOK(!/^\s*(?:export\s+)?COMPOSE_\w+\s*=/m.test(text), CUSTOM);
  if (stack.service === 'server') {
    requireOK(
      !value(text, 'OYA_FLEET_RUNTIME') &&
        !value(text, 'OYA_MANAGED_IMAGE') &&
        !value(text, 'OYA_CLOUD_IMAGE') &&
        (!value(text, 'OYA_STORAGE') || value(text, 'OYA_STORAGE') === 'sqlite'),
      CUSTOM,
    );
  } else {
    requireOK(/^oya-control-plane:[\w.-]+$/.test(value(text, 'OYA_IMAGE')), CUSTOM);
    for (const key of ['POSTGRES_PASSWORD', 'OYA_BROWSER_IMAGE']) requireOK(value(text, key), CUSTOM);
  }
  return text;
}

/** Explicit ownership prevents Compose discovery from selecting a parent or override file. */
function compose(stack, args, error = CHECK, options = {}) {
  const common = ['compose', '--project-directory', stack.dir, '-f', stack.config, '--env-file', stack.env];
  return command('docker', [...common, ...args], error, options);
}

/** Inspect only ownership labels, not the environment which holds credentials. */
async function owned(stack, id) {
  const keys = ['project', 'project.working_dir', 'project.config_files', 'service'];
  const format = keys.map((k) => '{{index .Config.Labels "com.docker.compose.' + k + '"}}').join('\n');
  const result = await command('docker', ['inspect', '--format', format, id], CHECK);
  const expected = [stack.project, stack.dir, stack.config, stack.service].join('\n');
  requireOK(result.trim() === expected, 'Compose ownership mismatch. Use the checkout that owns this stack.');
}

/** A failed recreation may leave the original service stopped or absent. Only its pending retry may resume. */
export async function inspect(stack, pending = false) {
  const env = settings(stack);
  const optional = join(stack.dir, 'oya.env');
  const extra = stack.service === 'control-plane' && existsSync(optional) ? file(optional) : null;
  const id = (await compose(stack, ['ps', '--all', '--quiet', stack.service])).trim();
  if (pending && !id) {
    if (stack.service === 'control-plane') await sourceBuild(value(env, 'OYA_IMAGE'));
    return { env, extra };
  }
  requireOK(/^[a-f0-9]{12,64}$/.test(id), 'Expected one Oya service. Check the Compose project and start it first.');
  await owned(stack, id);
  if (stack.service === 'control-plane') await sourceBuild(id);
  const running = (await command('docker', ['inspect', '--format', '{{.State.Running}}', id], CHECK)).trim() === 'true';
  if (!running && pending) return { env, extra, id };
  requireOK(running, 'Oya is stopped. Start it before updating.');
  const version = await command(
    'docker',
    ['exec', id, 'node', '-p', 'require("/browser/package.json").version'],
    CHECK,
  );
  const tag = 'v' + version.trim();
  requireOK(STABLE.test(tag), 'Unknown installed version. Update manually before enabling daily updates.');
  return { env, extra, tag, id };
}

/** Reuse two tags per checkout. The previous image remains available while the next one builds. */
export function nextSlot(env, pending) {
  if (pending?.slot === 'a' || pending?.slot === 'b') return pending.slot;
  return value(env, 'OYA_IMAGE').endsWith('-a') ? 'b' : 'a';
}

/** The existing build helper excludes desktop binaries. Never call deploy, which prints the API key. */
async function buildPostgres(slot) {
  const key = createHash('sha256').update(process.cwd()).digest('hex');
  const image = 'oya-control-plane:auto-' + key + '-' + slot;
  const build =
    'set -euo pipefail; source deployments/lib.sh; build_image "$1" "$(docker version --format "{{.Server.Os}}/{{.Server.Arch}}")"';
  await command('bash', ['-c', build, 'oya-update', image], 'Build failed. Check Docker build capacity and retry.', {
    timeout: BUILD_MS,
    quiet: true,
  });
  return image;
}

/** A successful probe must come from the new service, not an unrelated public reverse proxy. */
export async function ready(stack, tag) {
  const current = await inspect(stack);
  const logs =
    stack.service === 'server' ? 'docker compose logs server' : 'deployments/docker/deploy.sh logs control-plane';
  const error = 'Readiness check failed. Inspect ' + logs + ', then retry with ./update.sh auto run.';
  requireOK(current.tag === tag, error);
  const probe =
    'for i in $(seq 1 60); do wget -Y off -T 2 -qO /dev/null http://127.0.0.1:3100/readyz && exit 0; sleep 1; done; exit 1';
  await command('docker', ['exec', current.id, 'sh', '-c', probe], error, { timeout: RESTART_MS, quiet: true });
}

/** Do not override a stop, manual deployment or configuration change during a long image build. */
async function verifyService(stack, previous) {
  const current = await inspect(stack, !previous.tag);
  requireOK(
    current.id === previous.id && current.tag === previous.tag,
    'The running service changed during the update. Check the deployment and retry.',
  );
  requireOK(
    current.env === previous.env && current.extra === previous.extra,
    'Settings changed during the build. Review them and retry.',
  );
}

/** No removal, orphan cleanup, scale change, credential rotation or browser repinning. */
export async function deploy(stack, release, previous) {
  const { env } = previous;
  await verifyService(stack, previous);
  let image;
  console.log('Building ' + stack.service + ' for ' + release.tag);
  if (stack.service === 'server')
    await compose(stack, ['build', 'server'], 'Build failed. Check Docker build capacity and retry.', {
      timeout: BUILD_MS,
      quiet: true,
    });
  else image = await buildPostgres(release.slot);
  await verifyService(stack, previous);
  if (image) save(stack.env, env.replace(/^OYA_IMAGE=[^\r\n]*/m, 'OYA_IMAGE=' + image));
  console.log('Restarting ' + stack.service);
  await compose(
    stack,
    ['up', '-d', '--no-deps', '--no-build', '--pull', 'never', '--force-recreate', stack.service],
    'Restart failed. Check Compose logs and retry with ./update.sh auto run.',
    { timeout: RESTART_MS, quiet: true },
  );
  console.log('Checking readiness');
  await ready(stack, release.tag);
}
