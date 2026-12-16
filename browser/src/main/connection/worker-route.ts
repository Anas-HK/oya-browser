/** Resolve only the managed control connection privately without replacing its TLS name or global DNS. */
import { isIPv4 } from 'node:net';
import type { LookupFunction } from 'node:net';
import { WORKER_HANDSHAKE_TIMEOUT_MS } from './constants.ts';

// The same GKE Service range blocked from general egress by the worker NetworkPolicy.
const SERVICE_PREFIX = /^34\.118\.(?:22[4-9]|23[0-9])\./;
const IPV4 = 4;

/** ws uses the original URL for SNI, Host and certificate verification. Force one IPv4 answer. */
function privateLookup(ip: string, address: string): LookupFunction {
  const url = new URL(address);
  if (!isIPv4(ip) || !SERVICE_PREFIX.test(ip) || !/^wss:\/\/[a-z][a-z0-9.-]+\/ws$/.test(address))
    throw new Error('Invalid worker route');
  return (host, _options, done) => {
    if (host !== url.hostname) throw new Error('Unexpected worker host');
    done(null, ip, IPV4);
  };
}

/** A configured private worker fails closed if the managed address was rejected or the Secret is invalid. */
export function workerOptions(address: string, publicAddress: string) {
  const ip = process.env.OYA_WORKER_SERVICE_IP;
  const timeout = { handshakeTimeout: WORKER_HANDSHAKE_TIMEOUT_MS };
  if (ip === undefined) return address === publicAddress ? undefined : timeout;
  if (address === publicAddress) throw new Error('Missing managed worker route');
  return { ...timeout, family: IPV4, lookup: privateLookup(ip, address) };
}
