/** Isolated Docker contexts must ship the exact SDK transports exercised here. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reportingApi } from '../../src/reporting.ts';
import { usageReporter } from '../../src/usage.ts';

test('independent app builds vendor the current reporting SDK', () => {
  const read = (name: string) => readFileSync(new URL('../../../../' + name, import.meta.url), 'utf8');
  for (const target of ['server/src/modules/reporting/usage.ts', 'browser/src/main/local-mcp/usage.ts'])
    assert.equal(read(target), read('packages/sdk/src/usage.ts'));
  assert.equal(read('ui/src/lib/reporting.ts'), read('packages/sdk/src/reporting.ts'));
});

test('the account client uses only the selected session transport', async () => {
  const api = reportingApi(async <T>(path: string, body?: object) => ({ path, body }) as T);
  assert.deepEqual(await api.register('CI', 'id'), { path: '/reporting/servers', body: { name: 'CI', id: 'id' } });
  assert.deepEqual(await api.suppress('id', 'support'), {
    path: '/admin/reporting/suppress',
    body: { id: 'id', reason: 'support' },
  });
});

test('usage never follows redirects or forwards a credential in the body', async () => {
  const client = usageReporter(async (url, init) => {
    assert.equal(url, 'https://oyabrowser.com/api/telemetry/registered-server');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    assert.equal(init?.body, JSON.stringify({ version: '1', browsers: 2 }));
    return Response.json({ stopped: false });
  });
  assert.deepEqual(await client.server('test', '1', 2, new AbortController().signal), { stopped: false });
});
