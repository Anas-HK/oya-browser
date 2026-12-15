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

test('local activity rejects non-allowlisted fields and tool names before transport', async () => {
  const id = '00000000-0000-4000-8000-000000000000';
  const action = { kind: 'tool' as const, tool: 'type', duration_ms: 0, outcome: 'ok' as const };
  const report = { id, version: '1.0.374', platform: 'darwin', events: [action] };
  const signal = new AbortController().signal;
  let seen = 0;
  const api = usageReporter(async (url, init) => {
    seen++;
    assert.equal(url, 'https://oyabrowser.com/api/telemetry/local-mcp-activity');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test');
    assert.deepEqual(JSON.parse(String(init?.body)), report);
    return Response.json({ stopped: false });
  });
  await api.activity(report, signal, 'test');
  for (const event of [
    { ...action, tool: 'not-a-tool' },
    { ...action, arguments: {} },
    { ...action, duration_ms: -1 },
    { ...action, duration_ms: 0.5 },
    { ...action, outcome: 'private' },
  ]) {
    await assert.rejects(api.activity({ ...report, events: [event as typeof action] }, signal));
  }
  await assert.rejects(api.activity({ ...report, events: Array(25).fill(action) }, signal));
  assert.equal(seen, 1);
});
