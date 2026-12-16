/**
 * Where direct Kubernetes calls go and how they prove who they are. Read from the operator's own
 * kubectl configuration, so a direct call can never reach a cluster kubectl would not.
 */
import { readFileSync } from 'node:fs';
import { kubectl } from '../../../../modules/control/managed.ts';
import { HTTPS_PORT } from './constants.ts';
import { usable } from './kube-api.ts';

/** One API server and the caller's identity on it. TLS is always verified against `ca`. */
export interface Cluster {
  /** The API server's host, without brackets. */
  host: string;
  /** Its port. */
  port: number;
  /** The authority its certificate must chain to. */
  ca: Buffer;
  /** The name its certificate carries, when that is not the host. */
  servername?: string;
  /** A client certificate, with its key. */
  cert?: Buffer;
  /** The client certificate's key. */
  key?: Buffer;
  /** A bearer token, read afresh for each call because a service-account token rotates. */
  token?: () => string;
}

/** Where a pod finds its service account. */
const MOUNT = '/var/run/secrets/kubernetes.io/serviceaccount';

/** What resolving needs from outside, so a test can stand in for kubectl, the environment and the disk. */
export interface Sources {
  /** Runs kubectl. */
  run: (args: string[]) => Promise<string>;
  /** The process environment. */
  env: Record<string, string | undefined>;
  /** Reads a file. */
  read: (path: string) => Buffer;
}

/** The real sources. */
const REAL: Sources = { run: kubectl, env: process.env, read: (path) => readFileSync(path) };

/** PEM bytes given inline as base64 or as a file. */
const pem = (read: Sources['read'], data?: string, file?: string) =>
  data ? Buffer.from(data, 'base64') : file ? read(file) : undefined;

/** A client certificate or a token; null for a credential plugin, which only kubectl can run. */
function identity(user, read: Sources['read']) {
  if (user.exec || user['auth-provider'] || impersonates(user)) return null;
  const cert = pem(read, user['client-certificate-data'], user['client-certificate']);
  const key = pem(read, user['client-key-data'], user['client-key']);
  if (cert && key) return { cert, key };
  return bearer(user, read);
}

/** Whether the user entry acts as someone else: only kubectl sends those headers. */
const impersonates = (user) => Object.keys(user).some((field) => field === 'as' || field.startsWith('as-'));

/** A static token, or one re-read from its file on every call. */
function bearer(user, read: Sources['read']) {
  if (user.token) return { token: () => String(user.token) };
  return user.tokenFile ? { token: () => read(user.tokenFile).toString().trim() } : null;
}

/** The variables kubectl reads a proxy from, which a direct call would ignore. */
const PROXY_VARS = ['HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy'];

/** Whether the cluster entry is one a plain verified TLS call can reach: no proxy, no path prefix, verification on. */
function reachable(cluster, url: URL, env: Sources['env']) {
  if (cluster['insecure-skip-tls-verify'] || cluster['proxy-url'] || PROXY_VARS.some((name) => env[name])) return false;
  return url.protocol === 'https:' && url.pathname === '/';
}

/** The cluster kubectl's current context names, or null when it needs something only kubectl does. */
function fromKubeconfig(view, { read, env }: Sources): Cluster | null {
  const cluster = view.clusters[0].cluster;
  const url = new URL(cluster.server);
  const who = identity(view.users[0].user, read);
  const ca = pem(read, cluster['certificate-authority-data'], cluster['certificate-authority']);
  if (!who || !ca || !reachable(cluster, url, env)) return null;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  return { host, port: Number(url.port) || HTTPS_PORT, ca, servername: cluster['tls-server-name'], ...who };
}

/** The API server a pod is told about, with its mounted service account; null outside a cluster. */
function inCluster({ env, read }: Sources): Cluster | null {
  const host = env.KUBERNETES_SERVICE_HOST;
  if (!host) return null;
  const token = () => read(`${MOUNT}/token`).toString().trim();
  return { host, port: Number(env.KUBERNETES_SERVICE_PORT) || HTTPS_PORT, ca: read(`${MOUNT}/ca.crt`), token };
}

/**
 * The cluster to call directly, or null to keep using kubectl. A kubeconfig wins, as it does for
 * kubectl; with none, the pod's own service account. Anything unreadable or unsupported is null:
 * a wrong guess here would send a claim to the wrong cluster or skip certificate checks.
 */
export async function resolve(sources: Sources = REAL): Promise<Cluster | null> {
  let view;
  try {
    view = JSON.parse(await sources.run(['config', 'view', '--raw', '--minify', '-o', 'json']));
  } catch (error) {
    // Only "there is no kubeconfig" means the pod's own cluster; a kubectl that merely failed must not repoint the pool.
    return NO_CONTEXT.test(String(error?.message)) ? quietly(() => inCluster(sources)) : null;
  }
  return quietly(() => fromKubeconfig(view, sources));
}

/** What kubectl says when no kubeconfig names a context. */
const NO_CONTEXT = /current-context must exist/;

/** `make()`, or null when it throws: an unreadable file or a malformed entry means kubectl. */
function quietly(make: () => Cluster | null) {
  try {
    return make();
  } catch {
    return null;
  }
}

/**
 * The cluster to call directly, only if it answers a probe; OYA_K8S_DIRECT=0 is the operator's way back
 * to kubectl without a rebuild.
 */
export async function probed(sources: Sources = REAL) {
  if (sources.env.OYA_K8S_DIRECT === '0') return null;
  const found = await resolve(sources);
  return found && (await usable(found)) ? found : null;
}

/** The one answer for this process. */
let chosen: Promise<Cluster | null> | undefined;

/**
 * Resolves once per process and says which transport won. Once, because switching mid-flight would
 * let a kubectl replay of a patch that already applied read as a lost race and claim a second pod.
 * The cost: a changed kubeconfig, a rotated static credential or a rotated cluster CA takes effect on restart.
 */
export function cluster(): Promise<Cluster | null> {
  chosen ??= probed().then((found) => {
    console.log(`[warm] Kubernetes transport: ${found ? 'direct' : 'kubectl'}`);
    return found;
  });
  return chosen;
}
