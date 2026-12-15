/** Accept only stable official tags that passed the production push workflow at this exact commit. */
import { API, FETCH_MS, ORIGIN, REPO, SHA, STABLE } from './constants.mjs';
import { command, requireOK, Blocked } from './host.mjs';

/** Always inspect real history. Refuse URL rewriting or local update hooks. */
async function git(...args) {
  return (
    await command(
      'git',
      ['-c', 'core.hooksPath=/dev/null', ...args],
      'Could not verify Git history. Check connectivity and restore a clean official main checkout.',
      { timeout: FETCH_MS },
    )
  ).trim();
}

/** Preserve tracked edits and avoid overwriting untracked local configuration. */
export async function clean() {
  requireOK(
    (await git('remote', 'get-url', 'origin')) === ORIGIN,
    'Unsupported origin. Use the official Oya HTTPS checkout.',
  );
  requireOK((await git('branch', '--show-current')) === 'main', 'Switch to the main branch before enabling updates.');
  const status = await git('status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none');
  requireOK(!status, 'Local changes detected. Save them outside this checkout before retrying.');
}

/** Anonymous public GitHub metadata only. No installed account tokens, redirects or remote commands. */
async function metadata(path) {
  const error = 'Release check failed. Check access to api.github.com and retry later.';
  const json = await command('curl', ['-q', '--fail', '--silent', '--max-time', '12', API + path], error);
  try {
    return JSON.parse(json);
  } catch {
    throw new Blocked(error);
  }
}

/** The release page is published before the CI gate. An in-progress or failed tag must wait. */
async function successful(tag) {
  const response = await metadata('/actions/workflows/deploy-prod.yaml/runs?event=push&status=success&branch=' + tag);
  const run = response.workflow_runs?.find(
    (r) =>
      r.event === 'push' &&
      r.status === 'completed' &&
      r.conclusion === 'success' &&
      r.head_branch === tag &&
      r.head_repository?.full_name === REPO &&
      SHA.test(r.head_sha),
  );
  requireOK(run, 'Release is awaiting a successful production build. Retry later.');
  return run.head_sha;
}

/** Recover shallow installer clones without moving the working tree or trusting local tags. */
async function fetchTag(tag) {
  const depth = (await git('rev-parse', '--is-shallow-repository')) === 'true' ? ['--unshallow'] : [];
  await git(
    'fetch',
    '--quiet',
    '--no-tags',
    '--no-recurse-submodules',
    ...depth,
    ORIGIN,
    '+refs/heads/main:refs/remotes/origin/main',
    '+refs/tags/' + tag + ':refs/oya/auto-target',
  );
  return git('rev-parse', 'refs/oya/auto-target^{commit}');
}

/** Reject a moved tag, a release built from a side branch or a commit with mismatched package metadata. */
async function verified(tag) {
  const sha = await successful(tag);
  requireOK((await fetchTag(tag)) === sha, 'Release tag and build disagree. Wait for a verified release.');
  await git('merge-base', '--is-ancestor', sha, 'refs/remotes/origin/main');
  await git('merge-base', '--is-ancestor', 'HEAD', 'refs/remotes/origin/main');
  const pkg = JSON.parse(await git('show', sha + ':browser/package.json'));
  requireOK('v' + pkg.version === tag, 'Release version mismatch. Wait for a corrected release.');
  return { tag, sha };
}

/** An interrupted deployment retries the same verified target, even if checkout HEAD already moved. */
export async function target(pending) {
  const release = await metadata(pending ? '/releases/tags/' + pending.tag : '/releases/latest');
  const tag = release.tag_name;
  requireOK(
    release.draft === false && release.prerelease === false && release.published_at && STABLE.test(tag),
    'No published stable release found. Retry later.',
  );
  const result = await verified(tag);
  requireOK(
    !pending || (pending.sha === result.sha && pending.tag === tag),
    'Pending release changed. Check the deployment manually.',
  );
  return result;
}

/** Compare numeric components rather than ordering version strings lexicographically. */
export function compare(a, b) {
  requireOK(STABLE.test(a) && STABLE.test(b), 'Unknown installed version. Verify the running server manually.');
  const parts = (s) => s.slice(1).split('.').map(Number);
  const right = parts(b);
  return (
    parts(a)
      .map((value, i) => value - right[i])
      .find(Boolean) ?? 0
  );
}

/** The target may already be behind a newly cloned main branch. Never rewind it. */
export async function canAdvance(sha) {
  const head = await git('rev-parse', 'HEAD');
  if (head === sha) return true;
  if ((await git('merge-base', 'HEAD', sha)) === sha) return false;
  await git('merge-base', '--is-ancestor', 'HEAD', sha);
  return true;
}

/** A new local edit between discovery and deployment is still protected. */
export async function advance(sha) {
  await clean();
  await git('merge', '--quiet', '--ff-only', '--no-overwrite-ignore', sha);
  requireOK((await git('rev-parse', 'HEAD')) === sha, 'Checkout changed. Check main and retry.');
}
