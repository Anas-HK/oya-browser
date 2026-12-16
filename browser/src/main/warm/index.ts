/** Hold a fresh Electron process before Boot until one operator-bound assignment arrives. */
import { mkdirSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import {
  CLAIM_DIR,
  CLAIM_SOCKET,
  DELIVERY_MS,
  MAX_CLAIM_BYTES,
  OWNER_ONLY,
  MINUTE_MS,
  MAX_TIMER_MS,
} from './constants.ts';

/** Never accept process options, arbitrary overrides or a second identity. */
const required = [
  'OYA_API_KEY',
  'OYA_SERVER_URL',
  'OYA_BROWSER_ID',
  'OYA_BROWSER_NAME',
  'OYA_ENROLLMENT_TOKEN',
  'OYA_PROVIDER',
  'OYA_AUTO_CONNECT',
  'OYA_MAX_LIFETIME_MINUTES',
];
/** A persona may be omitted when the project uses its default. */
const allowed = new Set([...required, 'OYA_PERSONA']);

/** Validate the entire frame before modifying any environment variable. */
function validateAssignment(raw: string, uid: string) {
  const message = JSON.parse(raw);
  const env = message.env;
  if (message.uid !== uid || env?.OYA_PROVIDER !== 'oya-cloud' || env.OYA_AUTO_CONNECT !== 'true') throw Error();
  if (required.some((name) => !env[name])) throw Error();
  for (const [key, value] of Object.entries(env)) {
    if (!allowed.has(key) || typeof value !== 'string' || /[\0\r\n]/.test(value)) throw Error();
  }
  return env;
}

/** The entrypoint cannot see environment changes made after it launched Electron. */
function assignmentLifetime(env: Record<string, string>) {
  const ms = Number(env.OYA_MAX_LIFETIME_MINUTES) * MINUTE_MS;
  if (!Number.isSafeInteger(ms) || ms <= 0 || ms > MAX_TIMER_MS) throw Error();
  return ms;
}

/** Bound the complete message before accepting a single environment override. */
async function readFrame(socket: Socket) {
  const chunks: Buffer[] = [];
  for await (const chunk of socket.iterator({ destroyOnReturn: false })) {
    if (socket.bytesRead > MAX_CLAIM_BYTES) throw Error();
    chunks.push(chunk);
  }
  if (!socket.readableEnded) throw Error();
  return Buffer.concat(chunks).toString();
}

/** Never leave a partially delivered assignment waiting indefinitely. */
async function receiveAssignment(socket: Socket, env: NodeJS.ProcessEnv) {
  const timer = setTimeout(() => socket.destroy(), DELIVERY_MS);
  const raw = await readFrame(socket).finally(() => clearTimeout(timer));
  const values = validateAssignment(raw, env.OYA_WARM_UID!);
  const ms = assignmentLifetime(values);
  Object.assign(env, values);
  socket.end('accepted');
  return ms;
}

/** Close the listener before processing a frame. Even a malformed delivery consumes the worker. */
function listenForAssignment(path: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const server = createServer({ allowHalfOpen: true });
    server.once('connection', (socket) => {
      server.close();
      resolve(socket.on('error', () => {}));
    });
    server.once('error', reject).listen(path);
  });
}

/** Reject attempts to rebind an existing identity or bootstrap a desktop. */
export async function awaitAssignment(env: NodeJS.ProcessEnv, directory = CLAIM_DIR) {
  if (env.OYA_DOCKER !== 'true' || !env.OYA_WARM_UID || [...allowed].some((key) => env[key])) throw Error();
  mkdirSync(directory, { mode: OWNER_ONLY });
  const socket = await listenForAssignment(join(directory, CLAIM_SOCKET));
  return receiveAssignment(socket, env).catch(() => {
    socket.destroy();
    throw Error('Worker assignment failed');
  });
}

/** Hold app startup until the one-shot handoff. Never open a window if it fails. */
export async function waitForWorker(app: Pick<Electron.App, 'exit'>) {
  try {
    const delay = await awaitAssignment(process.env);
    setTimeout(() => app.exit(), delay).unref();
    return true;
  } catch {
    app.exit(1);
    return false;
  }
}
