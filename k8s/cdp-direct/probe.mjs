/** Probe only public TLS and refusal paths. No real ticket, cookie or API key goes into deployment traffic. */
import { request } from 'node:https';
import { randomBytes } from 'node:crypto';
import { resolve4, resolve6 } from 'node:dns/promises';
import { setTimeout as delay } from 'node:timers/promises';
import {
  BAD_REQUEST,
  HOST,
  NOT_FOUND,
  POLL_MS,
  RETRIES,
  TICKET_BYTES,
  TLS_TIMEOUT,
  UNAUTHORIZED,
  WEBSOCKET_BYTES,
  WORKER,
} from './limits.mjs';

/** The isolated Service is IPv4 only. Refuse a stale AAAA record that would send some clients elsewhere. */
async function destinations(host) {
  const v6 = await resolve6(host).catch((error) => {
    if (error.code === 'ENODATA') return [];
    throw error;
  });
  return [...(await resolve4(host)), ...v6];
}

/** Require exactly the verified address, without silently following an alias to a shared proxy. */
export async function pointsTo(host, address, resolve = destinations) {
  const records = await resolve(host);
  if (records.length !== 1 || records[0] !== address) throw Error();
}

/** Verify the public certificate against the requested hostname while dialing only the known address. */
function probe(ip, host, path) {
  const headers = {
    host,
    Connection: 'Upgrade',
    Upgrade: 'websocket',
    'Sec-WebSocket-Version': '13',
    'Sec-WebSocket-Key': randomBytes(WEBSOCKET_BYTES).toString('base64'),
  };
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: ip,
      servername: host,
      headers,
      path,
      agent: false,
      signal: AbortSignal.timeout(TLS_TIMEOUT),
    });
    req.once('response', (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.once('upgrade', (_, socket) => {
      socket.destroy();
      reject(Error());
    });
    req.once('error', reject);
    req.end();
  });
}

/** The worker never handles CDP. A well-formed random ticket must reach the real gateway and fail there. */
export async function checkListener(ip, check = probe) {
  const fake = randomBytes(TICKET_BYTES).toString('base64url');
  if ((await check(ip, WORKER, '/connect')) !== NOT_FOUND) throw Error();
  for (const path of ['/api', '/ws']) if ((await check(ip, HOST, path)) !== NOT_FOUND) throw Error();
  if ((await check(ip, HOST, '/connect')) !== BAD_REQUEST) throw Error();
  if ((await check(ip, HOST, '/connect?ticket=' + fake + '&browser=probe')) !== UNAUTHORIZED) throw Error();
}

/** Allow bounded time for a new record to propagate. Never change the active route during a wait. */
export async function published(ip) {
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    if (
      await pointsTo(HOST, ip).then(
        () => true,
        () => false,
      )
    )
      return checkListener(ip);
    await delay(POLL_MS);
  }
  throw Error();
}
