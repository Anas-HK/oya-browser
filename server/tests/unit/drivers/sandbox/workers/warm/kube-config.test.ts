/**
 * Unit tests for choosing where direct Kubernetes calls go: the kubeconfig kubectl would use, else
 * the pod's service account, else nothing (kubectl), with every source injected.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { kubeServer } from '../../../../support/kube-server.ts';
import { probed, resolve, type Sources } from '../../../../../../src/drivers/sandbox/workers/warm/kube-config.ts';

const b64 = (text: string) => Buffer.from(text).toString('base64');
const MOUNT = '/var/run/secrets/kubernetes.io/serviceaccount';

/** A minified kubeconfig view with `cluster` and `user` laid over a working default. */
const view = (cluster: object = {}, user: object = { token: 'static' }) => ({
  clusters: [{ cluster: { server: 'https://10.0.0.1:6443', 'certificate-authority-data': b64('CA'), ...cluster } }],
  users: [{ user }],
});

/** Sources whose kubectl answers `config` (or fails when null) and whose disk holds `files`. */
function sources(config: object | null, files: Record<string, string> = {}, env = {}): Sources {
  return {
    run: async () => {
      if (!config) throw new Error('current-context must exist in order to minify');
      return JSON.stringify(config);
    },
    env,
    read: (path) => {
      if (!(path in files)) throw new Error('ENOENT');
      return Buffer.from(files[path]);
    },
  };
}

describe('resolve', () => {
  it('asks kubectl for the context it would itself use', async () => {
    const asked: string[][] = [];
    const run = async (args: string[]) => (asked.push(args), JSON.stringify(view()));
    await resolve({ ...sources(view()), run });
    assert.deepEqual(asked, [['config', 'view', '--raw', '--minify', '-o', 'json']]);
  });

  it('uses the kubeconfig’s client certificate', async () => {
    const user = { 'client-certificate-data': b64('CERT'), 'client-key-data': b64('KEY') };
    const found = await resolve(sources(view({ 'tls-server-name': 'kube' }, user)));
    assert.deepEqual(
      [found.host, found.port, String(found.ca), String(found.cert), String(found.key), found.servername],
      ['10.0.0.1', 6443, 'CA', 'CERT', 'KEY', 'kube'],
    );
    assert.equal(found.token, undefined);
  });

  it('reads certificate, key and authority from files when the kubeconfig names files', async () => {
    const user = { 'client-certificate': '/c', 'client-key': '/k' };
    const cluster = { 'certificate-authority-data': undefined, 'certificate-authority': '/ca' };
    const found = await resolve(sources(view(cluster, user), { '/c': 'CERT', '/k': 'KEY', '/ca': 'CA' }));
    assert.deepEqual([String(found.ca), String(found.cert), String(found.key)], ['CA', 'CERT', 'KEY']);
  });

  it('uses a static token, and the default port when the server names none', async () => {
    const found = await resolve(sources(view({ server: 'https://[fd00::1]' })));
    assert.deepEqual([found.host, found.port, found.token()], ['fd00::1', 443, 'static']);
  });

  it('re-reads a token file on every call, because it rotates', async () => {
    const files = { '/t': 'one\n' };
    const found = await resolve(sources(view({}, { tokenFile: '/t' }), files));
    assert.equal(found.token(), 'one');
    files['/t'] = 'two\n';
    assert.equal(found.token(), 'two');
  });

  for (const [why, cluster, user] of [
    ['a credential plugin', {}, { exec: { command: 'gke-gcloud-auth-plugin' } }],
    ['an auth provider', {}, { 'auth-provider': { name: 'gcp' } }],
    ['no credential at all', {}, {}],
    ['disabled certificate checks', { 'insecure-skip-tls-verify': true }, { token: 't' }],
    ['no certificate authority', { 'certificate-authority-data': undefined }, { token: 't' }],
    ['a proxy', { 'proxy-url': 'http://proxy' }, { token: 't' }],
    ['impersonation', {}, { token: 't', as: 'someone' }],
    ['impersonated groups', {}, { token: 't', 'as-groups': ['g'] }],
    ['a plain-http server', { server: 'http://10.0.0.1:8080' }, { token: 't' }],
    ['a path prefix', { server: 'https://host/k8s/clusters/c-1' }, { token: 't' }],
    ['an unreadable file', {}, { 'client-certificate': '/missing', 'client-key': '/missing' }],
  ] as const)
    it(`leaves ${why} to kubectl`, async () => {
      assert.equal(await resolve(sources(view(cluster, user))), null);
    });

  it('leaves a cluster behind an environment proxy to kubectl', async () => {
    assert.equal(await resolve(sources(view(), {}, { HTTPS_PROXY: 'http://proxy:3128' })), null);
  });

  it('a kubectl that merely failed never repoints the pool at the pod’s own cluster', async () => {
    const files = { [`${MOUNT}/token`]: 't', [`${MOUNT}/ca.crt`]: 'CA' };
    const broken = {
      ...sources(null, files, { KUBERNETES_SERVICE_HOST: '10.96.0.1' }),
      run: async () => Promise.reject(new Error('kubectl timed out')),
    };
    assert.equal(await resolve(broken), null);
  });

  it('leaves a malformed view to kubectl even inside a cluster', async () => {
    const inside = { KUBERNETES_SERVICE_HOST: '10.96.0.1' };
    assert.equal(await resolve(sources({ clusters: [] }, {}, inside)), null);
  });

  it('with no kubeconfig, uses the pod’s service account and re-reads its token', async () => {
    const files = { [`${MOUNT}/token`]: 'first', [`${MOUNT}/ca.crt`]: 'CA' };
    const env = { KUBERNETES_SERVICE_HOST: '10.96.0.1', KUBERNETES_SERVICE_PORT: '6443' };
    const found = await resolve(sources(null, files, env));
    assert.deepEqual([found.host, found.port, String(found.ca), found.token()], ['10.96.0.1', 6443, 'CA', 'first']);
    files[`${MOUNT}/token`] = 'rotated';
    assert.equal(found.token(), 'rotated');
  });

  it('with no kubeconfig and no service account, there is nothing to call directly', async () => {
    assert.equal(await resolve(sources(null)), null);
    assert.equal(await resolve(sources(null, {}, { KUBERNETES_SERVICE_HOST: '10.96.0.1' })), null);
  });
});

describe('probed', () => {
  /** Sources whose kubeconfig points at a fake API server answering `minor` as its version. */
  async function pointedAt(minor: string, env = {}) {
    const api = await kubeServer({ version: { major: '1', minor } });
    const server = {
      server: `https://localhost:${api.cluster.port}`,
      'certificate-authority-data': b64(String(api.tls.cert)),
    };
    return { api, sources: sources(view(server), {}, env) };
  }

  it('chooses the direct transport when the API server answers and is new enough', async () => {
    const { api, sources: found } = await pointedAt('34');
    assert.equal((await probed(found))?.port, api.cluster.port);
    await api.stop();
  });

  it('leaves a server too old to close stdin to kubectl', async () => {
    const { api, sources: found } = await pointedAt('29');
    assert.equal(await probed(found), null);
    await api.stop();
  });

  it('OYA_K8S_DIRECT=0 sends everything through kubectl without asking the cluster anything', async () => {
    const { api, sources: found } = await pointedAt('34', { OYA_K8S_DIRECT: '0' });
    assert.equal(await probed(found), null);
    assert.equal(api.seen.connections, 0);
    await api.stop();
  });
});
