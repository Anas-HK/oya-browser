// A public https address for one portal, so a cloud browser can reach it: the portals run on this machine.
// A Cloudflare quick tunnel (the `tunnel` service in compose.yaml, no account), rewriting the Host header
// so the portal server serves that portal. It lasts one run; each run gets a new address.
import { execFileSync } from 'node:child_process';

/** How long to wait for the tunnel's address to answer. */
const TUNNEL_TIMEOUT_MS = 120_000;

/** How often to look for it. */
const POLL_MS = 2_000;

/** Opens the tunnel to the portal served at `host` (e.g. availity.mock.localhost) and answers its https address. */
export async function openTunnel(host: string) {
  compose(host, 'up', '-d', '--force-recreate', 'tunnel');
  const deadline = Date.now() + TUNNEL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const url = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(compose(host, 'logs', 'tunnel'))?.[0];
    if (url && (await reachable(url))) return url;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  closeTunnel();
  throw new Error('The tunnel did not open: docker compose --profile cloud logs tunnel');
}

/** Closes the tunnel; safe to call when none is open. */
export function closeTunnel() {
  compose('', 'rm', '-sf', 'tunnel');
}

/** Whether the address answers yet: a new tunnel takes a few seconds to resolve. */
const reachable = (url: string) =>
  fetch(`${url}/`).then(
    (r) => r.ok,
    () => false,
  );

/** Runs `docker compose --profile cloud …` from the demo folder, with the portal host the tunnel serves. */
function compose(host: string, ...args: string[]) {
  return execFileSync('docker', ['compose', '--profile', 'cloud', ...args], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, TUNNEL_HOST: host },
    encoding: 'utf8',
    stdio: 'pipe',
  });
}
