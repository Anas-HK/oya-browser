/** Build a single immutable production rollout from a tag and the two Secret apply receipts. */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RELEASE } from '../warm-pool/release/limits.mjs';

/** Hash only opaque metadata. Credentials must never be read by the renderer or copied to a template. */
function revision(name) {
  const value = readFileSync(join(process.env.RUNNER_TEMP, name + '-revision'), 'utf8').trim();
  if (!value) throw Error('Missing deployment Secret revision.');
  return createHash('sha256').update(value).digest('hex');
}

/** A retry with changed settings replaces only the deployments consuming that Secret. */
function stamp(name, version) {
  const annotations = { 'oya.io/secret-revision': version };
  const metadata = { name, namespace: process.env.NAMESPACE };
  const spec = { template: { metadata: { annotations } } };
  return { patch: JSON.stringify({ apiVersion: 'apps/v1', kind: 'Deployment', metadata, spec }) };
}

/** A separate Kustomization inherits the production overlay unchanged and pins each released image. */
function overlay(env) {
  const newTag = env.GITHUB_REF_NAME;
  const names = [env.IMAGE_SERVER, env.IMAGE_BROWSER, env.IMAGE_PORTAL_MOCKS];
  if (!env.NAMESPACE || !RELEASE.test(newTag) || !names.every(Boolean)) throw Error('Missing release settings.');
  const app = revision('app');
  const patches = [stamp('server', app), stamp('browser', app), stamp('portal-mocks', revision('portals'))];
  const images = names.map((name) => ({ name, newTag }));
  return {
    apiVersion: 'kustomize.config.k8s.io/v1beta1',
    kind: 'Kustomization',
    resources: ['../prod'],
    images,
    patches,
  };
}

const directory = 'k8s/overlays/release';
const manifest = overlay(process.env);
mkdirSync(directory);
writeFileSync(join(directory, 'kustomization.yaml'), JSON.stringify(manifest), { flag: 'wx' });
