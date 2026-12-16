/** Version-checked release transaction. The pool controller alone retires and replenishes idle pods. */
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { CONFLICT, DEPLOYMENT, IMAGE, INVALID_PATCH, RELEASE, ROLLOUT_MS, RUNTIME, SOURCE } from './limits.mjs';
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

/** Only the deployed release, still consuming this runtime Secret, may refresh workers. */
function controller(deployment, tag) {
  const server = deployment.spec.template.spec.containers.find((c) => c.name === 'server');
  const source = server?.env?.find((e) => e.name === IMAGE)?.valueFrom?.secretKeyRef;
  if (server?.image !== SOURCE + '-server:' + tag || source?.name !== 'oya-worker-runtime' || source.key !== IMAGE)
    throw new Conflict();
  return deployment;
}

/** RollingUpdate must finish before an idle browser can prove the new server has read its settings. */
function rolled(d) {
  const wanted = d.spec.replicas;
  const status = d.status;
  return (
    wanted > 0 &&
    status.observedGeneration === d.metadata.generation &&
    status.updatedReplicas === wanted &&
    status.availableReplicas === wanted &&
    status.replicas === wanted
  );
}

/** The existing deploy workflow serializes releases. Also protect against an operator editing the pod template. */
function sameDeployment(a, b) {
  if (!uid(a) || uid(a) !== uid(b) || a.metadata.generation !== b.metadata.generation) throw new Conflict();
}

/** A unique annotation lets a timed-out PATCH be distinguished from someone else's restart. */
async function restart(api, before) {
  const token = randomUUID();
  const value = { ...before.spec.template.metadata.annotations, rollout: token };
  const patch = [
    test('/metadata/uid', uid(before)),
    test('/metadata/generation', before.metadata.generation),
    { op: 'add', path: '/spec/template/metadata/annotations', value },
  ];
  const next = await api('PATCH', DEPLOYMENT, patch).catch(() => api('GET', DEPLOYMENT));
  if (uid(next) !== uid(before) || next.spec.template.metadata.annotations?.rollout !== token) {
    sameDeployment(before, next);
    throw Error();
  }
  return next;
}

/** Monitor both generations until all replicas and the full idle reserve agree. */
async function verify(ctx, secret, config) {
  const { api, wait } = ctx;
  await wait(ROLLOUT_MS, async () => {
    const current = await api('GET', DEPLOYMENT);
    sameDeployment(ctx.deployment, current);
    sameSecret(secret, await api('GET', RUNTIME));
    return rolled(current) && (await replenished(api, config));
  });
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
  ctx.deployment = await restart(ctx.api, ctx.deployment);
  await verify(ctx, restored, ctx.before);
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

/** A retry with the right digest still has to prove readiness, including after an interrupted server refresh. */
async function upgrade(ctx, prior, target) {
  ctx.stage = 'worker probe';
  await probe(ctx.api, target, ctx.wait);
  ctx.stage = 'runtime update';
  await guard(ctx, prior);
  ctx.changed = await replace(ctx.api, prior, target.image);
  ctx.stage = 'server rollout';
  await guard(ctx, ctx.changed);
  ctx.deployment = await restart(ctx.api, ctx.deployment);
  ctx.stage = 'rollout verification';
  await verify(ctx, ctx.changed, target);
}

/** Skip opt-outs before obtaining registry credentials. Validate every mutable input before publishing. */
async function refresh(ctx, env) {
  const prior = await ctx.api('GET', RUNTIME, undefined, true);
  if (!prior) return 'Skipped. No warm pool configured.';
  ctx.before = settings(prior);
  if (!ctx.before) return 'Skipped. Warm pool disabled.';
  const tag = env.GITHUB_REF_NAME;
  if (!RELEASE.test(tag)) throw Error();
  ctx.deployment = controller(await ctx.api('GET', DEPLOYMENT), tag);
  ctx.stage = 'probe cleanup';
  await reap(ctx.api);
  ctx.stage = 'image mirror';
  const image = await ctx.publish(ctx.before.image, env);
  const current = ctx.before.image === image;
  if (current) {
    ctx.stage = 'readiness verification';
    await verify(ctx, prior, ctx.before);
  } else await upgrade(ctx, prior, { ...ctx.before, image });
  return (current ? 'Already current' : 'Updated') + ' ' + tag + '. Verified idle workers: ' + ctx.before.count + '.';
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
