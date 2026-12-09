/**
 * "My login does not stick": sign in, lose the server for a moment, sign in
 * again (a fresh session replaces the old one), get the server back. The fresh
 * session must survive the reconnect, and reach the server.
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { goto, evalInTab } from './lib.mjs';
import { startStack, startServer, stopServer, rest, waitUntil, connected } from './stack.mjs';

// A site whose /login?as=x sets a long-lived session cookie.
const site = createServer((req, res) => {
  const as = new URL(req.url, 'http://x').searchParams.get('as');
  if (as) res.setHeader('Set-Cookie', `sid=${as}; Max-Age=86400; Path=/`);
  res.end(`<!doctype html><title>site</title>cookie: ${req.headers.cookie || 'none'}`);
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const url = (p) => `http://127.0.0.1:${site.address().port}${p}`;
const sid = async () => (await rest('/pool/cookies')).cookies?.find((c) => c.name === 'sid')?.value;

const stack = await startStack();
let verdict = 'FAILED';
try {
  await goto(stack.app, url('/login?as=first-session'), 2500);
  await waitUntil(async () => (await sid()) === 'first-session', 'the first session to reach the server');
  console.log('1. signed in; server has:', await sid());

  await stopServer(stack.server);
  await goto(stack.app, url('/login?as=fresh-session'), 2500);
  console.log('2. server down; signed in again locally:', await evalInTab(stack.app, 'document.cookie'));

  stack.server = await startServer(stack.dataDir);
  await waitUntil(async () => connected(), 'the desktop to reconnect', 60000);
  await new Promise((r) => setTimeout(r, 4000));
  await goto(stack.app, url('/'), 2500);
  const local = await evalInTab(stack.app, 'document.cookie');
  console.log('3. reconnected; the page sends:', local, '| server has:', await sid());
  assert.match(local, /sid=fresh-session/, 'the fresh login survived the reconnect');
  await waitUntil(async () => (await sid()) === 'fresh-session', 'the fresh session to reach the server', 15000);
  verdict = 'PASSED';
} finally {
  console.log(`login sticks across a reconnect: ${verdict}`);
  await stack.app.close().catch(() => {});
  await stopServer(stack.server);
  site.close();
}
