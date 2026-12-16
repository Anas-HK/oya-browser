/** Use the credentials selected by the deploy job. No manifests, tokens or API failures reach the job log. */
import { execFile } from 'node:child_process';
import { request } from 'node:https';
import { promisify } from 'node:util';
import { MAX_OUTPUT, NOT_FOUND, OK, REDIRECT, REQUEST_MS } from './limits.mjs';

const execute = promisify(execFile);

/** Capture child failures privately. Never put a token in argv or pass the job's unrelated secrets to tools. */
export async function run(program, args, timeout = REQUEST_MS) {
  const { PATH, HOME, KUBECONFIG, CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE, GOOGLE_APPLICATION_CREDENTIALS } =
    process.env;
  const env = { PATH, HOME, KUBECONFIG };
  if (program === 'gcloud')
    Object.assign(env, { CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE, GOOGLE_APPLICATION_CREDENTIALS });
  const result = await execute(program, args, {
    env,
    timeout,
    maxBuffer: MAX_OUTPUT,
    encoding: 'buffer',
    killSignal: 'SIGKILL',
  });
  return result.stdout;
}

/** The GKE action issues a short-lived token. Use system roots for its DNS endpoint or the cluster CA. */
export function connection(view) {
  const { cluster } = view.clusters[0];
  const { token } = view.users[0].user;
  const url = new URL(cluster.server);
  if (
    !token ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    cluster['insecure-skip-tls-verify'] ||
    cluster['proxy-url']
  )
    throw Error();
  const ca = cluster['certificate-authority-data'];
  return {
    hostname: url.hostname,
    port: url.port,
    rejectUnauthorized: true,
    ca: ca && Buffer.from(ca, 'base64'),
    headers: { authorization: `Bearer ${token}` },
  };
}

/** Only an explicit Kubernetes NotFound response can stand in for an optional missing object. */
export function decode(status, body, optional) {
  const value = JSON.parse(body);
  if (optional && status === NOT_FOUND && value.kind === 'Status' && value.reason === 'NotFound') return null;
  if (status < OK || status >= REDIRECT) throw Object.assign(Error(), { status });
  return value;
}

/** Include a byte count for every JSON body. Node does not automatically frame DELETE preconditions. */
export function frame(method, body) {
  const type = method === 'PATCH' ? 'application/json-patch+json' : 'application/json';
  const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
  const headers = { 'content-type': type, 'content-length': payload?.length ?? 0 };
  return { payload, headers };
}

/** One bounded, non-redirecting API operation. Uncertain writes are reconciled by reading the object. */
async function send(config, method, path, body, optional) {
  const message = frame(method, body);
  const headers = { ...config.headers, ...message.headers };
  const options = { ...config, method, path, headers, signal: AbortSignal.timeout(REQUEST_MS) };
  const response = await new Promise((resolve, reject) => {
    const req = request(options, resolve);
    req.once('error', reject);
    req.end(message.payload);
  });
  const parts = [];
  let size = 0;
  for await (const part of response) {
    size += part.length;
    if (size > MAX_OUTPUT) throw Error();
    parts.push(part);
  }
  return decode(response.statusCode, Buffer.concat(parts), optional);
}

/** Read the runner's selected context once. All cluster operations use the Kubernetes API directly. */
export async function kubernetes() {
  const view = await run('kubectl', ['config', 'view', '--raw', '--minify', '--flatten', '-o', 'json']);
  const options = connection(JSON.parse(view));
  return (method, path, body, optional = false) => send(options, method, path, body, optional);
}
