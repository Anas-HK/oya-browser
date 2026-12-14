/** Exercise the browser policy over HTTP, including the MCP SDK's nested CORS middleware. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { once } from 'node:events';
import express from 'express';
import { installHttpPolicy } from '../../../src/app/http-policy.ts';
import { oauthRouter } from '../../../src/mcp/oauth/index.ts';
import { Status } from '../../../src/platform/http-status.ts';
import { restoreEnv } from '../support/data-dir.ts';

const CLIENT = 'https://client.example';
const OTHER = 'https://other.example';
const saved = process.env.OYA_CONSOLE_URL;
const servers = new Set<ReturnType<express.Express['listen']>>();

/** Mount the same policy as the entry point ahead of real OAuth handlers and a simple fallback. */
async function serve(origin: string | string[]) {
  const app = express();
  installHttpPolicy(app, origin);
  app.use(oauthRouter()!);
  app.use((req, res) => res.send(req.headers.authorization ?? 'page'));
  const server = app.listen(0, '127.0.0.1');
  servers.add(server);
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return `http://127.0.0.1:${address.port}`;
}

/** Ask for the headers used by bearer and streaming clients. */
function preflight(url: string, origin = CLIENT) {
  return fetch(url, {
    method: 'OPTIONS',
    headers: {
      origin,
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'Authorization, Content-Type, Mcp-Session-Id',
    },
  });
}

/** No response may opt into sharing cookies or disclose the server framework. */
function check(res: Response, expected: string | null) {
  assert.equal(res.headers.get('access-control-allow-origin'), expected, res.url);
  assert.equal(res.headers.get('access-control-allow-credentials'), null, res.url);
  assert.equal(res.headers.get('x-powered-by'), null, res.url);
}

let open: string;
let restricted: string;

before(async () => {
  process.env.OYA_CONSOLE_URL = 'https://oya.example';
  open = await serve('*');
  restricted = await serve([CLIENT]);
});

after(async () => {
  restoreEnv('OYA_CONSOLE_URL', saved);
  for (const server of servers) await new Promise((resolve) => server.close(resolve));
});

describe('browser access', () => {
  it('answers bearer preflights before the client endpoints run', async () => {
    for (const path of ['/api/health', '/mcp/pool', '/register', '/token', '/revoke', '/authorize']) {
      const res = await preflight(open + path);
      assert.equal(res.status, Status.NO_CONTENT);
      check(res, '*');
      assert.match(
        res.headers.get('access-control-allow-headers') ?? '',
        /Authorization, Content-Type, Mcp-Session-Id/i,
      );
    }
  });

  it('keeps bearer authorization intact on actual requests', async () => {
    for (const path of ['/api', '/mcp/example']) {
      const res = await fetch(open + path, { headers: { origin: CLIENT, authorization: 'Bearer example' } });
      check(res, '*');
      assert.equal(await res.text(), 'Bearer example');
    }
  });

  it('shares public machine discovery documents', async () => {
    for (const path of [
      '/json/list',
      '/json/version',
      '/openapi.json',
      '/llm.txt',
      '/llms.txt',
      '/docs.txt',
      '/.well-known/agent.json',
    ])
      check(await fetch(open + path, { headers: { origin: CLIENT } }), '*');
  });

  it('leaves console pages, probes and lookalike paths outside CORS', async () => {
    for (const path of [
      '/',
      '/admin',
      '/dashboard',
      '/login',
      '/livez',
      '/apix',
      '/mcp-tools',
      '/tokenize',
      '/docs.txt/more',
    ]) {
      check(await fetch(open + path, { headers: { origin: CLIENT } }), null);
      check(await preflight(open + path), null);
    }
  });

  for (const origin of [CLIENT, OTHER]) {
    const expected = origin === CLIENT ? CLIENT : null;
    it(`applies the configured list to preflight and actual requests from ${origin}`, async () => {
      for (const path of [
        '/api/health',
        '/mcp/pool',
        '/.well-known/oauth-authorization-server',
        '/.well-known/oauth-protected-resource/mcp/pool',
      ]) {
        const url = restricted + path;
        check(await preflight(url, origin), expected);
        const res = await fetch(url, { headers: { origin } });
        assert.equal(res.status, Status.OK);
        check(res, expected);
        assert.match(res.headers.get('vary') ?? '', /Origin/i);
      }
    });

    it(`preserves the configured policy on OAuth errors for ${origin}`, async () => {
      const res = await fetch(restricted + '/token', {
        method: 'POST',
        headers: { origin },
        body: new URLSearchParams(),
      });
      assert.equal(res.status, Status.BAD_REQUEST);
      check(res, expected);
    });
  }
});
