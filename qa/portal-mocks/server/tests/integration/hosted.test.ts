/**
 * A hosted copy (`MOCK_HOSTED=1`) over HTTP: the test endpoints (but RadMD's outbox) and the launcher are gone, nothing is
 * indexed, and the published password fails while the one set for this copy signs in.
 */
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { request, type IncomingHttpHeaders } from 'node:http';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

/** Port for this suite, apart from the others. */
const PORT = 4497;

/** The hosted copy's own password. */
const SECRET = 'Hosted-Only-Pass';

/** What a test sees of a response. */
interface Reply {
  /** HTTP status. */ status: number;
  /** Response body. */ text: string;
  /** Header policy returned by the hosted server. */ headers: IncomingHttpHeaders;
}

/** One request to the hosted copy, as `host`. */
function call(host: string, method: string, path: string, body?: object) {
  const data = body ? JSON.stringify(body) : undefined;
  const headers = { host: `${host}:${PORT}`, ...(data ? { 'content-type': 'application/json' } : {}) };
  return new Promise<Reply>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: PORT, method, path, headers }, (res) => {
      let text = '';
      res.on('data', (chunk: Buffer) => (text += chunk.toString()));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text, headers: res.headers }));
    });
    req.on('error', reject);
    req.end(data);
  });
}

let child: ChildProcess;

before(async () => {
  child = spawn(process.execPath, [fileURLToPath(new URL('../../src/app/server.ts', import.meta.url))], {
    env: {
      ...process.env,
      ...{ MOCK_HOSTED: '1', MOCK_PASSWORD: SECRET, MOCK_PORT: String(PORT) },
      ...{ MOCK_EMAIL_PROVIDER: 'local', MOCK_SMS_PROVIDER: 'local', MOCK_MAIL_URL: '' },
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  assert.ok(child.stdout);
  await once(child.stdout, 'data');
});

after(() => child.kill());

/** The Availity host. */
const AVAILITY = 'availity.mock.localhost';

test('hosted: every test endpoint is gone', async () => {
  for (const [method, path] of [
    ['POST', '/mock/reset'],
    ['GET', '/mock/totp?portal=availity'],
    ['GET', '/mock/state'],
    ['GET', '/mock/inbox'],
    ['GET', '/mock/outbox?to=dana@mock.test'],
  ] as const)
    assert.equal((await call(AVAILITY, method, path)).status, 404, path);
});

test('hosted: the launcher is gone, the three portals answer', async () => {
  assert.equal((await call('localhost', 'GET', '/')).status, 404);
  assert.notEqual((await call('radmd.mock.localhost', 'GET', '/')).status, 404);
  assert.notEqual((await call(AVAILITY, 'GET', '/availity/web/public.elegant.login')).status, 404);
  assert.notEqual((await call('providerportal.mock.localhost', 'GET', '/')).status, 404);
});

test('hosted: the outbox answers only on RadMD, where its emailed code is read', async () => {
  const outbox = (host: string) => call(host, 'GET', '/mock/outbox?to=jordan@mock.test');
  assert.equal((await outbox('providerportal.mock.localhost')).text, 'Not found\n');
  assert.equal((await outbox('radmd.mock.localhost')).text, 'no messages');
});

test('hosted: nothing is indexed', async () => {
  const robots = await call(AVAILITY, 'GET', '/robots.txt');
  assert.match(robots.text, /Disallow: \//);
  assert.equal(
    (await call(AVAILITY, 'GET', '/availity/web/public.elegant.login')).headers['x-robots-tag'],
    'noindex, nofollow',
  );
});

test('hosted: all portal pages, scripts, assets and refusals carry the same security baseline', async () => {
  for (const [host, path] of [
    [AVAILITY, '/availity/web/public.elegant.login'],
    ['radmd.mock.localhost', '/'],
    ['providerportal.mock.localhost', '/'],
    [AVAILITY, '/mock/ui.js'],
    [AVAILITY, '/mock/assets/fidelity.css'],
    [AVAILITY, '/mock/reset'],
    [AVAILITY, '/mock/health'],
  ] as const) {
    const { headers } = await call(host, 'GET', path);
    assert.equal(headers['x-robots-tag'], 'noindex, nofollow');
    assert.equal(headers['x-frame-options'], 'DENY');
    assert.equal(headers['x-content-type-options'], 'nosniff');
    assert.equal(headers['referrer-policy'], 'no-referrer');
    assert.equal(headers['strict-transport-security'], 'max-age=31536000');
    assert.match(String(headers['permissions-policy']), /camera=\(\)/);
    const csp = String(headers['content-security-policy']);
    for (const directive of ["default-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "form-action 'self'"])
      assert.ok(csp.includes(directive), path);
  }
});

test('hosted: the health check answers', async () => {
  assert.equal((await call(AVAILITY, 'GET', '/mock/health')).status, 200);
});

test('hosted: the published password fails and this copy’s own signs in', async () => {
  const published = await call(AVAILITY, 'POST', '/api/login', { userId: 'provider1', password: 'Mock!Pass2026' });
  assert.match(JSON.parse(published.text).error, /attempt/);
  const own = await call(AVAILITY, 'POST', '/api/login', { userId: 'provider1', password: SECRET });
  assert.equal(JSON.parse(own.text).next, '#/2sv');
});

test('hosted: wrong passwords never lock the shared demo login', async () => {
  for (let i = 0; i < 8; i++) await call(AVAILITY, 'POST', '/api/login', { userId: 'provider1', password: 'wrong' });
  const own = await call(AVAILITY, 'POST', '/api/login', { userId: 'provider1', password: SECRET });
  assert.equal(JSON.parse(own.text).next, '#/2sv');
});

test('hosted: an oversized body is refused and the server keeps answering', async () => {
  const huge = await call(AVAILITY, 'POST', '/api/login', { userId: 'provider1', password: 'x'.repeat(200_000) }).catch(
    () => ({ status: 0 }),
  );
  assert.notEqual(huge.status, 200);
  assert.equal((await call(AVAILITY, 'GET', '/mock/health')).status, 200);
});
