/**
 * A loopback stand-in for the Kubernetes API server: real TLS with a throwaway certificate, pod
 * PATCH answered by the test, and pod exec over the channel protocol. Nothing leaves the machine.
 */
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';

/** A self-signed certificate for localhost and its key, made with the system's openssl. */
export function selfSigned() {
  const dir = mkdtempSync(join(tmpdir(), 'oya-kube-tls-'));
  const [key, cert] = [join(dir, 'key.pem'), join(dir, 'cert.pem')];
  const subject = ['-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'];
  const args = ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-keyout', key, '-out', cert];
  execFileSync('openssl', [...args, ...subject], { stdio: 'ignore' });
  const made = { key: readFileSync(key), cert: readFileSync(cert) };
  rmSync(dir, { recursive: true, force: true });
  return made;
}

/** One PATCH the fake received. */
export interface SeenPatch {
  /** The request path. */
  path: string;
  /** Its headers. */
  headers: Record<string, any>;
  /** Its body. */
  body: string;
}

/** One exec the fake received. */
export interface SeenExec {
  /** The request URL, query included. */
  url: string;
  /** The upgrade request's headers. */
  headers: Record<string, any>;
  /** Every frame the client sent, as bytes. */
  frames: Buffer[];
}

/** How the fake answers: a PATCH reply ('drop' cuts the socket, 'truncate' cuts it part-way through the body), and what an exec does once stdin closes. */
export interface KubeScript {
  /** Answers each PATCH. */
  patch?: (seen: SeenPatch) => { status: number; body?: object } | 'drop' | 'truncate';
  /** The frames to send back once stdin closes; default is stdout 'accepted' then a success status. */
  exec?: (seen: SeenExec) => Buffer[];
  /** What GET /version answers; default is a current server. */
  version?: object;
  /** The subprotocol to agree to; false agrees to none. */
  protocol?: string | false;
}

/** A frame on `channel` carrying `text`. */
export const frame = (channel: number, text: string) => Buffer.concat([Buffer.from([channel]), Buffer.from(text)]);

/** The frames of a command that printed `out` and exited zero. */
export const succeeded = (out: string) => [frame(1, out), frame(3, JSON.stringify({ status: 'Success' }))];

/** Starts the fake; resolves with its cluster entry, what it saw, and how to stop it. */
export async function kubeServer(script: KubeScript = {}) {
  const tls = selfSigned();
  const seen = { patches: [] as SeenPatch[], execs: [] as SeenExec[], connections: 0 };
  const server = https.createServer(tls, (req, res) => {
    if (req.method === 'GET') return void res.end(JSON.stringify(script.version ?? { major: '1', minor: '34' }));
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const record = { path: req.url, headers: req.headers, body };
      seen.patches.push(record);
      const reply = script.patch ? script.patch(record) : { status: 200, body: {} };
      if (reply === 'drop') return req.socket.destroy();
      if (reply === 'truncate')
        return res.writeHead(200, { 'content-length': '100' }).write('{', () => req.socket.destroy());
      res.writeHead(reply.status, { 'content-type': 'application/json' }).end(JSON.stringify(reply.body ?? {}));
    });
  });
  server.on('secureConnection', () => seen.connections++);
  const handleProtocols = () => (script.protocol === undefined ? 'v5.channel.k8s.io' : script.protocol);
  const sockets = new WebSocketServer({ server, handleProtocols });
  sockets.on('connection', (ws, req) => {
    const record: SeenExec = { url: req.url, headers: req.headers, frames: [] };
    seen.execs.push(record);
    ws.on('message', (data: Buffer) => {
      record.frames.push(data);
      if (data[0] !== 255) return;
      for (const out of script.exec ? script.exec(record) : succeeded('accepted')) ws.send(out);
      ws.close();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const cluster = { host: '127.0.0.1', port, ca: tls.cert, servername: 'localhost', token: () => 'sa-token' };
  const stop = () => {
    for (const ws of sockets.clients) ws.terminate();
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  };
  return { cluster, seen, stop, tls };
}
