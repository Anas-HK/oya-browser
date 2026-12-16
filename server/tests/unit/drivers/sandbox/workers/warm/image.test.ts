/** Preserve the startup repository while Kubernetes rotates the projected image independently of the server. */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { settings } from '../../../../../../src/drivers/sandbox/workers/k8s.ts';
import { currentImage } from '../../../../../../src/drivers/sandbox/workers/warm/image.ts';

const repo = 'registry.example/fixture/browser@sha256:';
const image = repo + 'a'.repeat(64);
const next = repo + 'b'.repeat(64);
const projected = { OYA_CLOUD_IMAGE: image, OYA_K8S_WARM_POOL_SIZE: '1', OYA_K8S_PROJECTED_IMAGE: '1' };

it('keeps static settings on self-hosted deployments that have no mounted image', async () => {
  const config = settings({ OYA_CLOUD_IMAGE: 'oya:test', OYA_K8S_WARM_POOL_SIZE: '1' });
  assert.equal(await currentImage(config), config);
  assert.equal(typeof settings(projected).readProjectedImage, 'function');
});

it('observes promotion and rollback on the next operation without mutating startup settings', async () => {
  let desired = image;
  const config = { image, readProjectedImage: async () => desired };
  for (desired of [image, next, image]) {
    const active = await currentImage(config);
    assert.equal(active.image, desired);
    assert.equal(config.image, image);
  }
});

for (const value of ['', 'untrusted/' + next, next + '\n', next + ':latest', 'other:tag', image.slice(0, -1)])
  it('rejects missing, malformed and cross-repository targets without disclosing the value', async () => {
    await assert.rejects(currentImage({ image, readProjectedImage: async () => value }), {
      status: 503,
      message: 'The browser image is unavailable. Try again shortly.',
    });
  });

it('hides filesystem errors and never falls back to a stale image', async () => {
  const readProjectedImage = async () => {
    throw Error('private path');
  };
  await assert.rejects(currentImage({ image, readProjectedImage }), {
    status: 503,
    message: 'The browser image is unavailable. Try again shortly.',
  });
});
