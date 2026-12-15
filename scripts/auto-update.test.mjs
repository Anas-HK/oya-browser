/** The public updater against shallow local Git history, fake Compose, GitHub and cron. Never touches a host install. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORIGIN } from './auto-update/constants.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const read = (path) => readFileSync(path, 'utf8');
const write = (path, data) => writeFileSync(path, data, { mode: 0o700 });
const git = (cwd, ...args) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  }).trim();

/** Local-only transport for the production URL. All branch, ancestry and tag operations are real. */
function tools(home) {
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  write(
    join(bin, 'git'),
    `#!/bin/bash
args=()
for a in "$@"; do
 if [[ "$a" == "${ORIGIN}" ]]; then a="file://$HOME/upstream"; fi
 args+=("$a")
done
exec "${real}" "\${args[@]}"
`,
  );
  write(
    join(bin, 'curl'),
    `#!/bin/sh
case "$*" in
 *actions/workflows/deploy-prod.yaml*) cat "$HOME/actions";;
 *releases/*) cat "$HOME/release";;
 *) exit 1;;
esac
`,
  );
  write(
    join(bin, 'crontab'),
    `#!/bin/sh
if [ "$1" = -l ]; then
 if [ -f "$HOME/denied" ]; then echo 'access denied' >&2;exit 1; fi
 if [ ! -f "$HOME/cron" ]; then echo 'no crontab for tester' >&2;exit 1;fi
 cat "$HOME/cron"
else cat > "$HOME/cron";fi
`,
  );
  write(
    join(bin, 'docker'),
    `#!/bin/sh
echo "$*" >>"$HOME/docker"
echo "PRIVATE_SAMPLE" >&2
case "$*" in
 *"ps --all --quiet"*) if [ ! -f "$HOME/absent" ];then echo aaaaaaaaaaaaa;fi;;
 *"ai.oya.server-build"*) if [ -f "$HOME/custom" ];then echo custom;else echo source;fi;;
 *".State.Running"*) test -f "$HOME/stopped" && echo false || echo true;;
 inspect*) cat "$HOME/labels";;
 *"node -p"*) cat "$HOME/version";;
 *"readyz"*) test ! -f "$HOME/fail-ready";;
 version*) echo linux/amd64;;
 *"up -d"*) test ! -f "$HOME/fail-up" || exit 1;rm -f "$HOME/stopped";node -p "require('./browser/package.json').version" > "$HOME/version";;
 *build*) echo "PRIVATE_SAMPLE"; if [ -f "$HOME/edit-during-build" ];then echo UPDATED=1 > deployments/docker/oya.env;fi; if [ -f "$HOME/stop-during-build" ]; then touch "$HOME/stopped";fi; test ! -f "$HOME/fail-build";;
 *) exit 1;;
esac
`,
  );
}

/** Git commits exist only inside the test fixture. */
function commit(root, version) {
  write(join(root, 'browser/package.json'), JSON.stringify({ version }));
  git(root, 'add', '.');
  git(
    root,
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    version,
  );
  return git(root, 'rev-parse', 'HEAD');
}

/** The real entry point, installation files and deployment library live in a clean clone. */
function checkout(home) {
  const root = join(home, 'upstream'),
    app = join(home, 'app space');
  mkdirSync(root);
  mkdirSync(join(root, 'browser'));
  for (const path of [
    'scripts/auto-update',
    'deployments/lib.sh',
    'deployments/docker/compose.yaml',
    'docker-compose.yml',
    'update.sh',
    '.dockerignore',
    'Dockerfile',
  ]) {
    cpSync(join(repo, path), join(root, path), { recursive: true });
  }
  write(join(root, '.gitignore'), '.env\noya.env\noya-install.json\n');
  git(root, 'init', '-q', '-b', 'main');
  commit(root, '1.0.9');
  git(home, 'clone', '--quiet', '--depth=1', 'file://' + root, app);
  git(app, 'remote', 'set-url', 'origin', ORIGIN);
  const sha = commit(root, '1.0.10');
  git(
    root,
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=test@example.invalid',
    'tag',
    '-a',
    'v1.0.10',
    '-m',
    'fixture',
  );
  return { app, sha };
}

/** Synthetic metadata used to reject moved tags, non-production runs and pre-releases. */
function release(home, sha, tag = 'v1.0.10') {
  const job = {
    head_branch: tag,
    event: 'push',
    head_sha: sha,
    head_repository: { full_name: 'oya-browser/oya-browser' },
    status: 'completed',
    conclusion: 'success',
  };
  write(
    join(home, 'release'),
    JSON.stringify({ tag_name: tag, draft: false, prerelease: false, published_at: '2026-01-01' }),
  );
  write(join(home, 'actions'), JSON.stringify({ workflow_runs: [job] }));
  return job;
}

/** The deployment labels belong to the exact paths in this clone. */
function deployment(home, app, pg) {
  const dir = pg ? join(app, 'deployments/docker') : app;
  const labels = pg
    ? ['oya', dir, join(dir, 'compose.yaml'), 'control-plane']
    : ['oya-browser', dir, join(dir, 'docker-compose.yml'), 'server'];
  write(join(home, 'labels'), labels.join('\n') + '\n');
  const env = join(dir, '.env');
  const values = 'API_KEYS=PRIVATE_SAMPLE\nOYA_PROFILE_SECRET=PRIVATE_SAMPLE\nOYA_BROWSER_IMAGE=image@sha256:pinned\n';
  write(
    env,
    values +
      (pg
        ? 'POSTGRES_PASSWORD=PRIVATE_SAMPLE\nOYA_DOMAIN=localhost\nOYA_IMAGE=oya-control-plane:original\n'
        : 'OYA_STORAGE=sqlite\n'),
  );
  write(join(home, 'version'), '1.0.9\n');
  return env;
}

/** Keep unrelated credentials, real cron, Docker and external networks outside every case. */
function fixture(t, pg = false) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'oya-updates-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const { app, sha } = checkout(home);
  tools(home);
  const env = deployment(home, app, pg),
    job = release(home, sha);
  const path = (name) => join(home, name);
  const state = join(app, '.git/oya-auto/state.json');
  const run = (arg = 'run', ok = true) => invoke(home, app, arg, ok);
  return { home, app, env, state, path, job, run, sha };
}

/** Raw deployment output and settings must never enter status or diagnostics. */
function invoke(home, app, arg, ok) {
  const options = {
    cwd: app,
    encoding: 'utf8',
    timeout: 20000,
    env: { HOME: home, PATH: join(home, 'bin') + ':' + process.env.PATH },
  };
  const result = spawnSync('./update.sh', ['auto', arg], options);
  const output = result.stdout + result.stderr;
  assert.equal(result.status, ok ? 0 : 1, output);
  assert.doesNotMatch(output, /PRIVATE_SAMPLE/);
  return output;
}

test('one marked job preserves other jobs and disabling leaves services unchanged', (t) => {
  const f = fixture(t),
    cron = f.path('cron');
  assert.match(f.run('status'), /Never run/);
  write(cron, '# keep\n0 1 * * * true\n');
  f.run('enable');
  f.run('enable');
  assert.equal(read(cron).match(/oya-auto-update-/g).length, 1);
  assert.match(f.run('status'), /Enabled.*03:15/);
  f.run('disable');
  assert.equal(read(cron), '# keep\n0 1 * * * true\n');
  assert.doesNotMatch(read(f.path('docker')), / up /);
});

test('an inaccessible user crontab is never overwritten', (t) => {
  const f = fixture(t);
  write(f.path('denied'), '');
  assert.match(f.run('enable', false), /crontab/);
  assert.ok(!existsSync(f.path('cron')));
});

test('a shallow SQLite checkout advances only the server, then skips unchanged versions', (t) => {
  const f = fixture(t),
    before = read(f.env);
  assert.match(f.run(), /Verified v1.0.10/);
  assert.equal(git(f.app, 'rev-parse', 'HEAD'), f.sha);
  assert.equal(read(f.env), before);
  assert.match(f.run(), /Already current/);
  const calls = read(f.path('docker'));
  assert.equal(calls.match(/ up -d/g).length, 1);
  assert.doesNotMatch(calls, /--scale|--remove-orphans| pull | down /);
  assert.match(calls, /--no-deps .*server/);
  assert.equal(statSync(f.state).mode & 0o777, 0o600);
});

test('Postgres preserves secrets and browser pins and replaces only the server image', (t) => {
  const f = fixture(t, true),
    before = read(f.env);
  assert.match(f.run(), /Verified v1.0.10/);
  assert.match(read(f.env), /OYA_IMAGE=oya-control-plane:auto-[a-f0-9]{64}-a/);
  assert.equal(read(f.env).replace(/auto-[a-f0-9]{64}-a/, 'original'), before);
  assert.match(read(f.path('docker')), /--force-recreate control-plane/);
  assert.doesNotMatch(read(f.state), /PRIVATE_SAMPLE/);
});

test('a failed readiness probe stays pending and retries even after git and the container advanced', (t) => {
  const f = fixture(t, true),
    fail = f.path('fail-ready');
  write(fail, '');
  assert.match(f.run('run', false), /Readiness check failed/);
  assert.match(f.run('status'), /Pending · v1.0.10/);
  assert.equal(JSON.parse(read(f.state)).verified, undefined);
  rmSync(fail);
  assert.match(f.run(), /Verified v1.0.10/);
  assert.equal(read(f.path('docker')).match(/ up -d/g).length, 2);
});

test('a build failure and a stopped container can be retried without editing state', (t) => {
  const f = fixture(t);
  write(f.path('fail-build'), '');
  assert.match(f.run('run', false), /Build failed/);
  assert.equal(git(f.app, 'rev-parse', 'HEAD'), f.sha);
  rmSync(f.path('fail-build'));
  write(f.path('stopped'), '');
  assert.match(f.run(), /Verified/);
});

test('manual workflow runs and a successful build of a different commit are refused', (t) => {
  const f = fixture(t);
  const runs = (job) => write(f.path('actions'), JSON.stringify({ workflow_runs: [job] }));
  runs({ ...f.job, event: 'workflow_dispatch' });
  assert.match(f.run('run', false), /successful production build/);
  runs({ ...f.job, head_sha: 'a'.repeat(40) });
  assert.match(f.run('run', false), /disagree/);
  assert.doesNotMatch(read(f.path('docker')), / up /);
});

test('a newer running version cannot be downgraded', (t) => {
  const f = fixture(t);
  write(f.path('version'), '1.0.11');
  assert.match(f.run(), /Skipping older release/);
  assert.notEqual(git(f.app, 'rev-parse', 'HEAD'), f.sha);
});

test('overlap, local edits and divergent commits all block deployment', (t) => {
  const f = fixture(t),
    lock = join(f.app, '.git/oya-update.lock');
  mkdirSync(lock);
  assert.match(f.run('run', false), /already running/);
  rmSync(lock, { recursive: true });
  write(join(f.app, 'local-work'), 'local');
  assert.match(f.run('run', false), /Local changes/);
  commit(f.app, '1.0.8');
  assert.match(f.run('run', false), /Git history/);
  assert.doesNotMatch(read(f.path('docker')), / up /);
});

test('rejects ambiguous layouts, custom server images and another project’s container', (t) => {
  const f = fixture(t, true);
  write(join(f.app, '.env'), '');
  assert.match(f.run('run', false), /Expected one Docker/);
  rmSync(join(f.app, '.env'));
  write(f.path('custom'), '');
  write(join(f.app, 'oya-install.json'), JSON.stringify({ version: 2, target: 'docker', options: {} }));
  assert.match(f.run('run', false), /Custom deployment/);
  rmSync(f.path('custom'));
  write(f.path('labels'), 'other project');
  assert.match(f.run('run', false), /ownership mismatch/);
});

test('a scheduled run uses the private snapshot and a queued job after disable does no work', (t) => {
  const f = fixture(t);
  f.run('enable');
  const snapshot = join(f.app, '.git/oya-auto/runner/index.mjs');
  const env = { HOME: f.home, PATH: f.path('bin') + ':' + process.env.PATH };
  const scheduled = () =>
    execFileSync(process.execPath, [snapshot, 'scheduled'], { cwd: f.app, env, encoding: 'utf8' });
  assert.match(scheduled(), /Verified v1.0.10/);
  f.run('disable');
  const calls = read(f.path('docker'));
  assert.equal(scheduled(), '');
  assert.equal(read(f.path('docker')), calls);
});

test('a draft release cannot advance the checkout or touch running containers', (t) => {
  const f = fixture(t);
  write(f.path('release'), JSON.stringify({ tag_name: 'v1.0.10', draft: true, prerelease: false, published_at: null }));
  assert.match(f.run('run', false), /stable release/);
  assert.notEqual(git(f.app, 'rev-parse', 'HEAD'), f.sha);
  assert.doesNotMatch(read(f.path('docker')), / up /);
});

test('cron never restarts a stack an operator stopped or removed after a failure', (t) => {
  const f = fixture(t);
  f.run('enable');
  write(f.path('fail-build'), '');
  f.run('run', false);
  rmSync(f.path('fail-build'));
  write(f.path('stopped'), '');
  assert.match(f.run('scheduled', false), /stopped/);
  write(f.path('absent'), '');
  assert.match(f.run('scheduled', false), /Expected one Oya/);
  assert.doesNotMatch(read(f.path('docker')), / up /);
});

test('a newer manually restored deployment retires an obsolete pending release', (t) => {
  const f = fixture(t);
  write(f.path('fail-ready'), '');
  f.run('run', false);
  write(f.path('version'), '1.0.11');
  assert.match(f.run(), /Skipping older release/);
  assert.equal(JSON.parse(read(f.state)).pending, undefined);
});

test('a stop during an image build prevents cron from replacing the service or changing settings', (t) => {
  const f = fixture(t, true);
  f.run('enable');
  const original = read(f.env);
  write(f.path('stop-during-build'), '');
  assert.match(f.run('scheduled', false), /stopped/);
  assert.equal(read(f.env), original);
  assert.doesNotMatch(read(f.path('docker')), / up /);
});

/** Publish a later release in the local upstream for retry and retention checks. */
function publish(f, version) {
  const root = f.path('upstream');
  const sha = commit(root, version);
  git(root, 'tag', 'v' + version);
  release(f.home, sha, 'v' + version);
  return sha;
}

test('an empty quickstart settings file cannot replace working credentials', (t) => {
  const f = fixture(t);
  write(f.env, '');
  assert.match(f.run('run', false), /Restore the generated/);
  assert.ok(!existsSync(f.path('docker')));
});

test('changing optional Postgres settings while building prevents recreation', (t) => {
  const f = fixture(t, true);
  write(f.path('edit-during-build'), '');
  assert.match(f.run('run', false), /Settings changed/);
  assert.doesNotMatch(read(f.path('docker')), / up /);
});

test('a checkout-only fast-forward retires a stale pending release and deploys the newer build', (t) => {
  const f = fixture(t);
  write(f.path('fail-build'), '');
  f.run('run', false);
  rmSync(f.path('fail-build'));
  const sha = publish(f, '1.0.11');
  git(f.app, 'fetch', '-q', 'file://' + f.path('upstream'), 'main');
  git(f.app, 'merge', '--ff-only', sha);
  assert.match(f.run(), /Verified v1.0.11/);
});

test('successive Postgres deployments rotate only two server and base tags', (t) => {
  const f = fixture(t, true);
  f.run();
  for (const version of ['1.0.11', '1.0.12']) {
    publish(f, version);
    f.run();
  }
  const calls = read(f.path('docker'));
  for (const prefix of ['oya-server-base', 'oya-control-plane']) {
    const tags = calls.match(new RegExp(prefix + ':auto-[a-f0-9]{64}-[ab]', 'g'));
    assert.equal(new Set(tags).size, 2);
  }
});
