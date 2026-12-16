/** Copy a build-bound Linux manifest into the configured private registry and verify it by content. */
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { run } from './api.mjs';
import { COPY_MS, INSPECT_MS, SHA256, SOURCE } from './limits.mjs';

const REGISTRY = /^([a-z0-9-]+-docker\.pkg\.dev)\/([a-z][a-z0-9-]+)\/oya\/browser$/;

/** Bind credentials to the deployment project and the operator's existing immutable repository. */
export function repository(current, project) {
  const [repo, digest, extra] = current.split('@');
  const match = REGISTRY.exec(repo);
  if (!match || match[2] !== project || !SHA256.test(digest) || extra !== undefined) throw Error();
  return { repo, host: match[1] };
}

/** Skopeo emits the raw manifest bytes. Reject a tag substitution, registry rewrite or truncated response. */
function verified(bytes, digest) {
  if ('sha256:' + createHash('sha256').update(bytes).digest('hex') !== digest) throw Error();
  return JSON.parse(bytes);
}

/** Buildx can include attestation descriptors. Select exactly one Linux worker, never an attestation. */
export function linuxDigest(bytes, digest) {
  const manifest = verified(bytes, digest);
  if (!manifest.manifests && manifest.config && manifest.layers) return digest;
  const linux = manifest.manifests.filter(({ platform: p }) => p?.os === 'linux' && p.architecture === 'amd64');
  if (linux.length !== 1 || !SHA256.test(linux[0].digest)) throw Error();
  return linux[0].digest;
}

/** Contents stay in a private temporary file outside the checkout and are removed even after failure. */
async function withAuth(host, env, task) {
  const token = (await run('gcloud', ['auth', 'print-access-token', '--quiet'])).toString().trim();
  if (!token || !env.GH_TOKEN || !env.GITHUB_ACTOR) throw Error();
  const auth = (user, key) => ({ auth: Buffer.from(user + ':' + key).toString('base64') });
  const auths = { 'ghcr.io': auth(env.GITHUB_ACTOR, env.GH_TOKEN), [host]: auth('oauth2accesstoken', token) };
  const dir = await mkdtemp(join(tmpdir(), 'warm-registry-'));
  const file = join(dir, 'auth.json');
  try {
    await writeFile(file, JSON.stringify({ auths }), { mode: 0o600, flag: 'wx' });
    return await task((command, args) =>
      run('skopeo', [command, '--authfile', file, ...args], command === 'copy' ? COPY_MS : INSPECT_MS),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Verify the platform in the referenced config even when the build produced a single image manifest. */
export async function copy(repo, digest, registry, current) {
  if (!SHA256.test(digest)) throw Error();
  const source = 'docker://' + SOURCE + '@';
  const raw = (ref) => registry('inspect', ['--raw', ref]);
  const linux = linuxDigest(await raw(source + digest), digest);
  const config = JSON.parse(await registry('inspect', ['--config', source + linux]));
  if (config.os !== 'linux' || config.architecture !== 'amd64') throw Error();
  const target = 'docker://' + repo;
  if (current !== repo + '@' + linux)
    await registry('copy', ['--preserve-digests', source + linux, target + ':release-' + linux.split(':')[1]]);
  verified(await raw(target + '@' + linux), linux);
  return repo + '@' + linux;
}

/** Mirror only the digest passed by this workflow's build job, never the moving latest tag. */
export function mirror(current, env) {
  const { repo, host } = repository(current, env.WORKER_PROJECT);
  return withAuth(host, env, (registry) => copy(repo, env.WORKER_DIGEST, registry, current));
}
