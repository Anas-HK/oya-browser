/** Version-checked release transaction. The pool controller alone retires and replenishes idle pods. */
import { consumesImage, settled } from './controller.mjs';
import { isDeepStrictEqual } from 'node:util';
import { CONFLICT, DEPLOYMENT, IMAGE, INVALID_PATCH, RELEASE, ROLLOUT_MS, RUNTIME } from './limits.mjs';
import { settings, probe, reap, replenished, until } from './workers.mjs';
import { mirror } from './image.mjs';

/** Distinguish an intervening operator change from a bad image. Never restore over the operator. */
class Conflict extends Error {}
/** A disconnected writer cannot assume its request has finished or that it owns a later revision. */
class Uncertain extends Error {}

const test = (path, value) => ({ op: 'test', path, value });
const version = (obj) => obj.metadata.resourceVersion;
const uid = (obj) => obj.metadata.uid;
const encoded = (text) => Buffer.from(text).toString('base64');

/** A changed revision invalidates both a delayed release and an automatic rollback. */
function sameSecret(expected, current) {
  if (
    !current ||
    !uid(expected) ||
    !version(expected) ||
    uid(expected) !== uid(current) ||
    version(expected) !== version(current)
  )
    throw new Conflict();
}

/** Update only the image under the existing runtime field manager. Only a direct receipt can authorize rollback. */
async function replace(api, prior, image) {
  const value = encoded(image);
  const patch = [
    test('/metadata/resourceVersion', version(prior)),
    test('/data/' + IMAGE, prior.data[IMAGE]),
    { op: 'replace', path: '/data/' + IMAGE, value },
  ];
  const next = await api('PATCH', RUNTIME + '?fieldManager=oya-runtime', patch).catch((error) => {
    if ([CONFLICT, INVALID_PATCH].includes(error.status)) throw new Conflict();
    // A read can beat a delayed write or observe the same digest written by a different operator.
    throw new Uncertain();
  });
  if (!next?.metadata?.resourceVersion || version(next) === version(prior)) throw new Uncertain();
  if (uid(next) !== uid(prior) || !isDeepStrictEqual(next.data, { ...prior.data, [IMAGE]: value }))
    throw new Conflict();
  return next;
}

/** The existing deploy workflow serializes releases. Also protect against an operator editing the pod template. */
function sameDeployment(a, b) {
  if (!uid(a) || uid(a) !== uid(b) || a.metadata.generation !== b.metadata.generation) throw new Conflict();
}

/** Old server pods can still act on their startup settings after a successful Deployment rollout. */
async function waitForController(ctx, secret, config = undefined) {
  const { api, wait } = ctx;
  await wait(ROLLOUT_MS, async () => {
    const current = await api('GET', DEPLOYMENT);
    sameDeployment(ctx.deployment, current);
    sameSecret(secret, await api('GET', RUNTIME));
    if (!(await settled(api, current, ctx.tag))) return false;
    return !config || replenished(api, config);
  });
  await guard(ctx, secret);
}

/** Refuse to change any runtime other than the one checked before the potentially slow mirror and probe. */
async function guard(ctx, secret) {
  sameSecret(secret, await ctx.api('GET', RUNTIME));
  sameDeployment(ctx.deployment, await ctx.api('GET', DEPLOYMENT));
}

/** Re-read the version before any recovery. A new deployment or runtime setting belongs to its author. */
async function recover(ctx) {
  if (!ctx.changed) return 'No rollback needed.';
  await guard(ctx, ctx.changed);
  const restored = await replace(ctx.api, ctx.changed, ctx.before.image);
  await waitForController(ctx, restored, ctx.before);
  return 'Rollback verified.';
}

/** Return only fixed diagnostics. Kubernetes, registry and credential errors can contain private data. */
async function failure(ctx, error) {
  const prefix = 'Failed during ' + ctx.stage + '. ';
  const conflict = prefix + 'Configuration changed. Review concurrent changes before retrying.';
  if (error instanceof Conflict) return conflict;
  if (error instanceof Uncertain) return prefix + 'Update unconfirmed. Check the worker runtime before retrying.';
  try {
    return prefix + (await recover(ctx)) + ' Check the failed stage before retrying.';
  } catch (cause) {
    return cause instanceof Conflict
      ? conflict
      : prefix + 'Rollback unverified. Check the worker runtime before retrying.';
  }
}

/** Kubernetes updates the mounted key in place. The server keeps its connections while the reserve converges. */
async function upgrade(ctx, prior, target) {
  ctx.stage = 'worker probe';
  await probe(ctx.api, target, ctx.wait);
  ctx.stage = 'controller drain';
  await waitForController(ctx, prior);
  ctx.stage = 'runtime update';
  ctx.changed = await replace(ctx.api, prior, target.image);
  ctx.stage = 'rollout verification';
  await waitForController(ctx, ctx.changed, target);
}

/** Skip opt-outs before obtaining registry credentials. Validate every mutable input before publishing. */
async function refresh(ctx, env) {
  const prior = await ctx.api('GET', RUNTIME, undefined, true);
  if (!prior) return 'Skipped. No warm pool configured.';
  ctx.before = settings(prior);
  if (!ctx.before) return 'Skipped. Warm pool disabled.';
  const tag = env.GITHUB_REF_NAME;
  if (!RELEASE.test(tag)) throw Error();
  ctx.tag = tag;
  ctx.deployment = await ctx.api('GET', DEPLOYMENT);
  const { replicas, template } = ctx.deployment.spec;
  if (replicas !== 1 || !consumesImage(template.spec, tag)) throw new Conflict();
  ctx.stage = 'probe cleanup';
  await reap(ctx.api);
  ctx.stage = 'image mirror';
  const image = await ctx.publish(ctx.before.image, env);
  const current = ctx.before.image === image;
  if (current) {
    ctx.stage = 'readiness verification';
    await waitForController(ctx, prior, ctx.before);
  } else await upgrade(ctx, prior, { ...ctx.before, image });
  const result = current ? 'Worker image already current. Readiness verified for' : 'Worker image updated. Verified';
  const count = ctx.before.count;
  return tag + '. ' + result + ' ' + count + ' idle worker' + (count === 1 ? '.' : 's.');
}

/** The caller owns output and exit status. Throw no upstream text into a public runner log. */
export async function release(api, env, { publish = mirror, wait = until } = {}) {
  const ctx = { api, publish, wait, stage: 'runtime inspection' };
  try {
    return { ok: true, message: await refresh(ctx, env) };
  } catch (error) {
    return { ok: false, message: await failure(ctx, error) };
  }
}
