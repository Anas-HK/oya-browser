/** Verify the owner of this exact TCP connection without exporting the desktop bearer. */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import type { Socket } from 'node:net';
import { promisify } from 'node:util';
import * as C from './constants.ts';

const execute = promisify(execFile);

/** Run fixed system tools directly with bounded output and lifetime. */
async function inspect(file: string, args: string[]): Promise<string> {
  const options = { timeout: C.KEEL_CHECK_MS, killSignal: 'SIGKILL' as const, maxBuffer: C.KEEL_CHECK_BYTES };
  return (await execute(file, args, options)).stdout;
}

/** Match the client direction only. Shared sockets and ambiguous ownership fail closed. */
function owner(output: string, endpoint: string, uid: number): string {
  const matches = output.split(/^p/m).filter((record) => record.split('\n').includes('n' + endpoint));
  if (matches.length !== 1) return '';
  const [pid, user] = matches[0].split('\n');
  return user === 'u' + uid && /^[1-9]\d*$/.test(pid) ? pid : '';
}

/** Bind the signature check to a live reverse socket before and after inspecting its process. */
async function signed(socket: Socket, uid: number, run: typeof inspect): Promise<boolean> {
  const client = C.MCP_HOST + ':' + socket.remotePort;
  const endpoint = client + '->' + C.MCP_HOST + ':' + C.MCP_PORT;
  const list = () => run('/usr/sbin/lsof', ['-nP', '-a', '-iTCP@' + client, '-sTCP:ESTABLISHED', '-Fpun']);
  const pid = owner(await list(), endpoint, uid);
  if (!pid || socket.destroyed) return false;
  await run('/usr/bin/codesign', ['--verify', '-R=' + C.KEEL_REQUIREMENT, pid]);
  return owner(await list(), endpoint, uid) === pid && !socket.destroyed && socket.readable;
}

/** Missing or timed-out platform tools deny the request. */
function checkedPeer(socket: Socket, uid: number, run: typeof inspect): Promise<boolean> {
  return signed(socket, uid, run).catch(() => false);
}

/** Keep process inspection off the main thread and cap simultaneous unauthenticated work. */
export function keelVerifier(platform = process.platform, uid = process.getuid?.(), run = inspect) {
  let pending = 0;
  return async (socket: Socket): Promise<boolean | 'busy'> => {
    if (platform !== 'darwin' || uid === undefined) return false;
    if (pending >= C.KEEL_CHECK_LIMIT) return 'busy';
    if (socket.remoteAddress !== C.MCP_HOST || !socket.remotePort || socket.localPort !== C.MCP_PORT) return false;
    pending++;
    return checkedPeer(socket, uid, run).finally(() => pending--);
  };
}

/** Every command needs a fresh echo on the socket whose peer passed the OS check. */
export class KeelChallenges {
  /** A disconnected socket cannot leave a usable challenge behind. */
  private readonly pending = new WeakMap<Socket, string>();

  /** A second challenge invalidates the first without retaining unbounded state. */
  issue(socket: Socket): Record<string, string> {
    const nonce = randomBytes(C.MCP_TOKEN_BYTES).toString('hex');
    this.pending.set(socket, nonce);
    return { [C.KEEL_CHALLENGE]: nonce, 'Content-Length': '0', Connection: 'keep-alive' };
  }

  /** Consume even a failed attempt so neither guessed nor replayed responses are useful. */
  consume(socket: Socket, given: unknown): boolean {
    const nonce = this.pending.get(socket);
    this.pending.delete(socket);
    return !!nonce && nonce === given;
  }
}
