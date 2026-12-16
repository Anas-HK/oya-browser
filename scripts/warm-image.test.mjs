/** Test the release job's supply chain, TLS boundary and wiring without registry or cloud credentials. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { connection, decode, frame } from '../k8s/warm-pool/release/api.mjs';
import { copy, linuxDigest, repository } from '../k8s/warm-pool/release/image.mjs';

const repo = 'test-docker.pkg.dev/fixture/oya/browser';
const hash = (body) => 'sha256:' + createHash('sha256').update(body).digest('hex');
const manifest = Buffer.from(JSON.stringify({ schemaVersion: 2, config: {}, layers: [] }));
const linux = hash(manifest);
const amd64 = { os: 'linux', architecture: 'amd64' };
const platform = { platform: amd64, digest: linux };
const index = Buffer.from(
  JSON.stringify({ manifests: [{ platform: { os: 'unknown', architecture: 'unknown' } }, platform] }),
);
const digest = hash(index);

test('the private destination must be the existing pinned worker repository in the authenticated project', () => {
  const current = repo + '@' + digest;
  assert.equal(repository(current, 'fixture').repo, repo);
  for (const value of [
    repo + ':latest',
    current + '@x',
    'https://' + current,
    current.replace('fixture', 'other'),
    current.replace('oya/browser', 'other/browser'),
    current.replace('test-docker', 'host.invalid/test-docker'),
  ]) {
    assert.throws(() => repository(value, 'fixture'));
  }
  assert.throws(() => repository(current, ''));
});

test('refuses an ambiguous platform, missing worker, bad hash or mutable input', () => {
  for (const descriptors of [[platform, platform], [], [{ platform: amd64, digest: 'latest' }]]) {
    const body = Buffer.from(JSON.stringify({ manifests: descriptors }));
    assert.throws(() => linuxDigest(body, hash(body)));
  }
  assert.throws(() => linuxDigest(index, linux));
});

test('copies only the immutable amd64 manifest and validates the destination by digest', async () => {
  const calls = [];
  const registry = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd === 'copy') return;
    if (args.includes('--config')) return JSON.stringify(amd64);
    return args.at(-1).endsWith(digest) ? index : manifest;
  };
  assert.equal(await copy(repo, digest, registry), repo + '@' + linux);
  assert.equal(calls[2][1], '--preserve-digests');
  assert.ok(calls[2][2].endsWith('@' + linux));
  assert.ok(calls[2][3].startsWith('docker://' + repo + ':release-'));
  assert.equal(calls[3][2], 'docker://' + repo + '@' + linux);
});

test('a wrong architecture or altered mirror cannot reach runtime publication', async () => {
  const registry = async (cmd, args) =>
    args.includes('--config') ? JSON.stringify({ architecture: 'arm64', os: 'linux' }) : manifest;
  await assert.rejects(copy(repo, linux, registry));
  await assert.rejects(
    copy(repo, digest, async (cmd, args) => {
      if (args.includes('--config')) return JSON.stringify(amd64);
      if (cmd === 'copy') return;
      return args.at(-1).endsWith(digest) ? index : Buffer.from('bad');
    }),
  );
});

test('cluster access requires verified TLS and a token', () => {
  const view = (cluster, token) => ({ clusters: [{ cluster }], users: [{ user: { token } }] });
  const cluster = { server: 'https://fixture.example' };
  assert.equal(connection(view(cluster, 'synthetic')).rejectUnauthorized, true);
  for (const bad of [
    { server: 'http://fixture.example' },
    { ...cluster, 'insecure-skip-tls-verify': true },
    { ...cluster, 'proxy-url': 'https://other.example' },
  ])
    assert.throws(() => connection(view(bad, 'synthetic')));
  assert.throws(() => connection(view(cluster)));
});

test('only a real not-found response can skip the optional pool', () => {
  const missing = JSON.stringify({ kind: 'Status', reason: 'NotFound' });
  assert.equal(decode(404, missing, true), null);
  assert.throws(() => decode(404, missing, false));
  for (const code of [302, 401, 403, 404, 409, 500]) assert.throws(() => decode(code, '{}', true));
});

test('full releases consume their own build output inside the serialized deploy, after the normal rollout', () => {
  const flow = readFileSync(new URL('../.github/workflows/deploy-prod.yaml', import.meta.url), 'utf8');
  const build = flow.split('\n  build-browser:\n')[1].split('\n  build-portal-mocks:')[0];
  const deploy = flow.split('\n  deploy:\n')[1].split('\n  indexnow:')[0];
  assert.match(build, /digest: \$\{\{ steps.browser.outputs.digest \}\}/);
  assert.match(build, /docker\/build-push-action@\w+.*\n +id: browser/);
  assert.match(deploy, /group: deploy-oya-browser\s+cancel-in-progress: false/);
  assert.match(deploy, /packages: read/);
  assert.match(deploy, /Apply pinned images with Kustomize[^]*kubectl apply -k k8s\/overlays\/release/);
  assert.match(deploy, /node k8s\/scripts\/release-overlay.mjs/);
  for (const name of ['app', 'portals'])
    assert.ok(deploy.includes(`-o jsonpath='{.metadata.resourceVersion}' > "$RUNNER_TEMP/${name}-revision"`));
  assert.doesNotMatch(deploy, /kubectl (?:patch deployment|rollout restart)|Rolling restart/);
  assert.equal(deploy.match(/kubectl rollout status deployment\//g).length, 3);
  assert.match(deploy, /WORKER_DIGEST: \$\{\{ needs\['build-browser'\].outputs.digest \}\}/);
  assert.match(deploy, /WORKER_PROJECT: \$\{\{ secrets.GKE_PROJECT \}\}/);
  assert.match(
    deploy,
    /Wait for Kubernetes rollouts[^]*Refresh warm browser image[^]*run: node k8s\/warm-pool\/release\/index.mjs/,
  );
  assert.doesNotMatch(flow.split('\n  server-only:\n')[1], /warm-pool\/release/);
});

test('the probe DELETE sends its UID fence with an explicit length before the next request', () => {
  const body = { preconditions: { uid: 'probe', resourceVersion: '3' } };
  const { headers, payload } = frame('DELETE', body);
  assert.equal(headers['content-length'], Buffer.byteLength(JSON.stringify(body)));
  assert.deepEqual(JSON.parse(payload), body);
  assert.equal(frame('PATCH', []).headers['content-type'], 'application/json-patch+json');
  assert.equal(frame('GET').headers['content-length'], 0);
});

test('existing mirror content is verified without pushing another tag', async () => {
  const current = repo + '@' + linux;
  const registry = async (cmd, args) => {
    assert.equal(cmd, 'inspect');
    return args.includes('--config') ? JSON.stringify(amd64) : manifest;
  };
  assert.equal(await copy(repo, linux, registry, current), current);
});

test('public release summaries never dump live pod addresses, ingress or warning events', () => {
  const flow = readFileSync(new URL('../.github/workflows/deploy-prod.yaml', import.meta.url), 'utf8');
  assert.doesNotMatch(flow, /kubectl get (?:pods|events|svc|ingress)\b/);
  assert.doesNotMatch(flow, /\$deployed.*GITHUB_STEP_SUMMARY/);
  assert.match(flow, /Review cluster events privately/);
});
