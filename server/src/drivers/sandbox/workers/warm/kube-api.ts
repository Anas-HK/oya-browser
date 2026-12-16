/**
 * The two Kubernetes calls a warm claim makes, sent straight to the API server. Each kubectl
 * process costs over a hundred milliseconds before it sends anything; these reuse one connection
 * for the patch and open one socket for the exec. Errors name a status and nothing else, because
 * a response body or a worker's output could carry what was just delivered.
 */
import https from 'node:https';
import WebSocket from 'ws';
import { Status } from '../../../../platform/http-status.ts';
import type { Cluster } from './kube-config.ts';
import {
  API_TIMEOUT_MS,
  CHANNEL,
  EXEC_PROTOCOL,
  IDLE_SOCKET_MS,
  MAX_EXEC_OUTPUT,
  MIN_EXEC_MINOR,
} from './constants.ts';

/** Keeps the patch connection open between claims. */
const agent = new https.Agent({ keepAlive: true, timeout: IDLE_SOCKET_MS });

/**
 * How the server is verified and the caller identified at the TLS layer. Verification is stated, not
 * inherited: NODE_TLS_REJECT_UNAUTHORIZED=0 on the process must not hand the cluster token to an impostor.
 */
const tls = ({ ca, cert, key, servername }: Cluster) => ({ ca, cert, key, servername, rejectUnauthorized: true });

/** The bearer header, for a cluster that uses a token. */
const auth = ({ token }: Cluster) => (token ? { authorization: `Bearer ${token()}` } : {});

/** A pod's path. */
const podPath = (namespace: string, name: string) =>
  `/api/v1/namespaces/${encodeURIComponent(namespace)}/pods/${encodeURIComponent(name)}`;

/** A response's status and body. */
interface Reply {
  /** The HTTP status. */
  status: number;
  /** The body, whole. */
  text: string;
}

/** Reads a response to its end; one cut off part-way rejects, since nothing else would ever settle it. */
function whole(res, resolve: (reply: Reply) => void, reject: (error: Error) => void) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString() }));
  res.on('close', () => res.complete || reject(Error('Kubernetes patch did not complete')));
}

/** Sends one request (a merge patch when there is a body) and resolves with the reply; a timeout or a dropped socket rejects. */
function send(cluster: Cluster, path: string, body?: string): Promise<Reply> {
  const headers = { ...auth(cluster), ...(body ? { 'content-type': 'application/merge-patch+json' } : {}) };
  const to = { host: cluster.host, port: cluster.port, path, method: body ? 'PATCH' : 'GET', headers, agent };
  const options = { ...tls(cluster), ...to, signal: AbortSignal.timeout(API_TIMEOUT_MS) };
  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => whole(res, resolve, reject));
    req.on('error', () => reject(Error('Kubernetes patch did not complete')));
    req.end(body);
  });
}

/**
 * Whether the API server answers this identity over verified TLS and is new enough for `exec`.
 * Asked once before the direct transport is chosen: found out at claim time instead, every start
 * would fail and burn a standby pod where kubectl would have worked.
 */
export async function usable(cluster: Cluster) {
  try {
    const { status, text } = await send(cluster, '/version');
    return status === Status.OK && parseInt(JSON.parse(text).minor, 10) >= MIN_EXEC_MINOR;
  } catch {
    return false;
  }
}

/** Says which call the API server refused, by status alone, so an operator can tell this from any other failed start. */
const refused = (call: string, status: number) => console.warn(`[warm] Kubernetes ${call} refused (${status})`);

/**
 * Merge-patches a pod. The uid and resourceVersion inside `body` are the fence: a stale version is
 * a 409 and a deleted pod a 404, both a definite miss (null). Anything else throws and is never
 * retried, since the patch may have applied.
 */
export async function patch(cluster: Cluster, namespace: string, name: string, body: object) {
  const { status, text } = await send(cluster, podPath(namespace, name), JSON.stringify(body));
  if (status === Status.CONFLICT || status === Status.NOT_FOUND) return null;
  if (status === Status.OK) return JSON.parse(text);
  refused('patch', status);
  throw Error(`Kubernetes patch failed (${status})`);
}

/** What to run and where. */
export interface ExecTarget {
  /** The pod's namespace. */
  namespace: string;
  /** The pod. */
  pod: string;
  /** The container in it. */
  container: string;
  /** The program and its arguments. Never a credential: this travels in the URL. */
  command: string[];
}

/** The exec URL: the command and which streams to open. */
function execUrl(cluster: Cluster, { namespace, pod, container, command }: ExecTarget) {
  const host = cluster.host.includes(':') ? `[${cluster.host}]` : cluster.host;
  const query = new URLSearchParams({ container, stdin: 'true', stdout: 'true', stderr: 'true' });
  for (const part of command) query.append('command', part);
  return `wss://${host}:${cluster.port}${podPath(namespace, pod)}/exec?${query}`;
}

/** Ends an exec: an error, or its stdout. */
type Settle = (error: Error | null, out?: string) => void;

/** One exec: writes stdin, closes it, collects stdout and settles on the server's status frame. */
class ExecRun {
  /** The exec socket. */
  declare private readonly ws: WebSocket;
  /** Stdout so far. */
  private out = '';
  /** Whether the server reported a zero exit. */
  private succeeded = false;
  /** Ends the run when the server never answers. */
  declare private readonly timer: ReturnType<typeof setTimeout>;

  /** Opens the socket. `ws` refuses a server that does not agree to the one protocol offered, so `stdin` is sent only where it can be closed. */
  constructor(cluster: Cluster, target: ExecTarget, stdin: string, settle: Settle) {
    const options = { ...tls(cluster), headers: auth(cluster), maxPayload: MAX_EXEC_OUTPUT };
    this.ws = new WebSocket(execUrl(cluster, target), [EXEC_PROTOCOL], options);
    this.timer = setTimeout(() => this.ws.terminate(), API_TIMEOUT_MS);
    this.listen(stdin, settle);
  }

  /** Wires the socket's events; an error is followed by a close, which is where the run settles. */
  private listen(stdin: string, settle: Settle) {
    this.ws.on('open', () => this.write(stdin));
    this.ws.on('message', (frame: Buffer) => this.read(frame));
    this.ws.on('error', () => {});
    this.ws.on('unexpected-response', (_req, res) => (refused('exec', res.statusCode), this.ws.terminate()));
    this.ws.on('close', () => this.finish(settle));
  }

  /** Stdin as one frame, then the frame that closes it: the worker accepts nothing without the end. */
  private write(stdin: string) {
    this.ws.send(Buffer.concat([Buffer.from([CHANNEL.stdin]), Buffer.from(stdin)]));
    this.ws.send(Buffer.from([CHANNEL.close, CHANNEL.stdin]));
  }

  /** Keeps stdout and the exit status; stderr is dropped unread. */
  private read(frame: Buffer) {
    const [channel, data] = [frame[0], frame.subarray(1).toString()];
    if (channel === CHANNEL.stdout) this.out += data;
    if (channel === CHANNEL.status) this.succeeded = succeededIn(data);
    if (this.out.length > MAX_EXEC_OUTPUT) this.ws.terminate();
  }

  /** The socket closed: stdout after a zero exit, else one fixed error. */
  private finish(settle: Settle) {
    clearTimeout(this.timer);
    if (this.succeeded && this.out.length <= MAX_EXEC_OUTPUT) settle(null, this.out);
    else settle(Error('Kubernetes exec failed'));
  }
}

/** Whether a status frame reports success; an unreadable one does not. */
function succeededIn(data: string) {
  try {
    return JSON.parse(data).status === 'Success';
  } catch {
    return false;
  }
}

/**
 * Needs an API server that speaks the v5 exec protocol (Kubernetes 1.30 or later); an older one
 * refuses the socket and the claim fails without a credential having been sent.
 *
 * Runs `target.command` in a pod with `stdin` on its standard input and resolves with its stdout.
 * `stdin` is the only place a secret may go: it travels as a frame, never in the URL or a header.
 */
export function exec(cluster: Cluster, target: ExecTarget, stdin: string): Promise<string> {
  return new Promise((resolve, reject) => {
    new ExecRun(cluster, target, stdin, (error, out) => (error ? reject(error) : resolve(out)));
  });
}
