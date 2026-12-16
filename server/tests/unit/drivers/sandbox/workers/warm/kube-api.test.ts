/**
 * Unit tests for the direct Kubernetes calls a warm claim makes, against a loopback TLS server:
 * the fenced merge patch and its definite misses, and the exec that delivers stdin and closes it.
 */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { exec, patch, usable } from '../../../../../../src/drivers/sandbox/workers/warm/kube-api.ts';
import { frame, kubeServer, selfSigned, succeeded, type KubeScript } from '../../../../support/kube-server.ts';

const SECRET = 'synthetic-secret';
const TARGET = {
  namespace: 'pool',
  pod: 'oya-warm-1',
  container: 'browser',
  command: ['node', '-e', 'script', 'uid-1'],
};
const FENCED = { metadata: { uid: 'uid-1', resourceVersion: '14', labels: { 'oya-warm': 'claimed' } } };

let running: Awaited<ReturnType<typeof kubeServer>> | undefined;
/** Starts the fake API server for one test. */
async function serve(script: KubeScript = {}) {
  running = await kubeServer(script);
  return running;
}
afterEach(() => running?.stop());

describe('patch', () => {
  it('sends the fenced body as a merge patch, as the cluster’s identity', async () => {
    const { cluster, seen } = await serve({ patch: () => ({ status: 200, body: { kind: 'Pod' } }) });
    assert.deepEqual(await patch(cluster, 'pool', 'oya-warm-1', FENCED), { kind: 'Pod' });
    const [sent] = seen.patches;
    assert.equal(sent.path, '/api/v1/namespaces/pool/pods/oya-warm-1');
    assert.equal(sent.headers['content-type'], 'application/merge-patch+json');
    assert.equal(sent.headers.authorization, 'Bearer sa-token');
    assert.deepEqual(JSON.parse(sent.body), FENCED);
  });

  for (const [what, status] of [
    ['a version conflict', 409],
    ['a vanished pod', 404],
  ] as const)
    it(`${what} is a definite miss`, async () => {
      const { cluster } = await serve({ patch: () => ({ status }) });
      assert.equal(await patch(cluster, 'pool', 'oya-warm-1', FENCED), null);
    });

  it('an unknown status throws once, without a retry and without the response body', async () => {
    const { cluster, seen } = await serve({ patch: () => ({ status: 500, body: { message: SECRET } }) });
    await assert.rejects(patch(cluster, 'pool', 'oya-warm-1', FENCED), (error: Error) => {
      assert.equal(error.message, 'Kubernetes patch failed (500)');
      return true;
    });
    assert.equal(seen.patches.length, 1);
  });

  it('a dropped connection throws once and is not retried: the patch may have applied', async () => {
    const { cluster, seen } = await serve({ patch: () => 'drop' });
    await assert.rejects(patch(cluster, 'pool', 'oya-warm-1', FENCED), /did not complete/);
    assert.equal(seen.patches.length, 1);
  });

  it('a response cut off part-way throws instead of waiting forever', async () => {
    const { cluster } = await serve({ patch: () => 'truncate' });
    await assert.rejects(patch(cluster, 'pool', 'oya-warm-1', FENCED), /did not complete/);
  });

  it('reuses one connection across claims', async () => {
    const { cluster, seen } = await serve();
    await patch(cluster, 'pool', 'a', FENCED);
    await patch(cluster, 'pool', 'b', FENCED);
    assert.equal(seen.connections, 1);
  });

  it('refuses a server whose certificate the cluster’s authority did not sign', async () => {
    const { cluster, seen } = await serve();
    await assert.rejects(patch({ ...cluster, ca: selfSigned().cert }, 'pool', 'a', FENCED), /did not complete/);
    assert.equal(seen.patches.length, 0);
  });

  it('verifies the server even when the process was told not to', async () => {
    const saved = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
    const { cluster, seen } = await serve();
    const impostor = { ...cluster, ca: selfSigned().cert };
    try {
      await assert.rejects(patch(impostor, 'pool', 'a', FENCED), /did not complete/);
      await assert.rejects(exec(impostor, TARGET, SECRET), /Kubernetes exec failed/);
    } finally {
      if (saved === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      else process.env.NODE_TLS_REJECT_UNAUTHORIZED = saved;
    }
    assert.deepEqual([seen.patches.length, seen.execs.length], [0, 0]);
  });
});

describe('usable', () => {
  it('accepts a server new enough to close stdin, GKE’s "30+" included', async () => {
    assert.equal(await usable((await serve({ version: { major: '1', minor: '30+' } })).cluster), true);
  });

  it('refuses an older server, so kubectl keeps the claim working', async () => {
    assert.equal(await usable((await serve({ version: { major: '1', minor: '29' } })).cluster), false);
  });

  it('refuses a server it cannot verify or read', async () => {
    const { cluster } = await serve({ version: {} });
    assert.equal(await usable(cluster), false);
    assert.equal(await usable({ ...cluster, ca: selfSigned().cert }), false);
  });
});

describe('exec', () => {
  it('delivers stdin as one frame, closes it, and answers the command’s stdout', async () => {
    const { cluster, seen } = await serve();
    assert.equal(await exec(cluster, TARGET, SECRET), 'accepted');
    const [run] = seen.execs;
    assert.deepEqual(run.frames, [frame(0, SECRET), Buffer.from([255, 0])]);
    const query = new URL(run.url, 'https://k').searchParams;
    assert.deepEqual(query.getAll('command'), TARGET.command);
    assert.deepEqual([query.get('container'), query.get('stdin')], ['browser', 'true']);
  });

  it('carries the secret only in the stdin frame, never in the URL or a header', async () => {
    const { cluster, seen } = await serve();
    await exec(cluster, TARGET, SECRET);
    const [run] = seen.execs;
    assert.ok(!run.url.includes(SECRET));
    assert.ok(!JSON.stringify(run.headers).includes(SECRET));
  });

  it('a non-zero exit fails with one fixed message that holds none of the worker’s output', async () => {
    const failure = frame(3, JSON.stringify({ status: 'Failure', message: SECRET }));
    const { cluster } = await serve({ exec: () => [frame(1, SECRET), frame(2, SECRET), failure] });
    await assert.rejects(exec(cluster, TARGET, 'x'), (error: Error) => {
      assert.equal(error.message, 'Kubernetes exec failed');
      return true;
    });
  });

  it('a close with no status frame is a failure, whatever was printed', async () => {
    const { cluster } = await serve({ exec: () => [frame(1, 'accepted')] });
    await assert.rejects(exec(cluster, TARGET, 'x'), /Kubernetes exec failed/);
  });

  it('a server that cannot close stdin is refused before any credential is sent', async () => {
    const { cluster, seen } = await serve({ protocol: false });
    await assert.rejects(exec(cluster, TARGET, SECRET), /Kubernetes exec failed/);
    assert.deepEqual(
      seen.execs.flatMap((run) => run.frames),
      [],
    );
  });

  it('refuses output too long to be an acknowledgement', async () => {
    const { cluster } = await serve({ exec: () => succeeded('a'.repeat(5000)) });
    await assert.rejects(exec(cluster, TARGET, 'x'), /Kubernetes exec failed/);
  });

  it('ignores stderr and frames it does not know', async () => {
    const { cluster } = await serve({
      exec: () => [frame(2, 'noise'), frame(3, 'not json'), ...succeeded('accepted')],
    });
    assert.equal(await exec(cluster, TARGET, 'x'), 'accepted');
  });
});
