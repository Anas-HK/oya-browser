/** Local timing keeps protocol identifiers private and drops abandoned activity on workspace changes. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LocalActivity } from '../../../../src/main/local-mcp/activity.ts';
import { measure } from '../../../../src/main/local-mcp/measurement.ts';
import { LOCAL_TOOLS } from '../../../../src/main/local-mcp/tools.ts';
import { activityTool, ACTIVITY_BATCH } from '../../../../src/main/local-mcp/usage.ts';
import { ACTIVITY_CAPACITY, ACTIVITY_INTERVAL_MS, MCP_MAX_SESSIONS } from '../../../../src/main/local-mcp/constants.ts';

const settle = () => new Promise((r) => setImmediate(r));

test('every real tool is allowed, but arbitrary names are never sent', () => {
  for (const name of Object.keys(LOCAL_TOOLS)) assert.equal(activityTool(name), name);
  assert.equal(activityTool('__proto__'), 'unknown');
});

test('records zero latency, explicit closure once and only safe tool metadata', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 5;
  t.mock.method(performance, 'now', () => now);
  const events: any[] = [];
  const a = new LocalActivity(async (batch) => {
    events.push(...batch);
  });
  const init = { id: 1, jsonrpc: '2.0', method: 'initialize' };
  measure(a, 'private', init)!({ result: {} });
  now += 5;
  const tool = { ...init, method: 'tools/call', params: { name: 'type', arguments: { text: 'private' } } };
  measure(a, 'private', tool)!({ result: { isError: true } });
  measure(a, 'private', { ...tool, params: { name: 'private' } })!({ result: {} });
  assert.equal(measure(a, 'private', { ...tool, id: undefined }), undefined);
  assert.equal(measure(a, 'private', { ...init, method: 'tools/list' }), undefined);
  a.end('private');
  a.end('private');
  t.mock.timers.tick(ACTIVITY_INTERVAL_MS);
  await settle();
  assert.deepEqual(events, [
    { kind: 'initialize', duration_ms: 0, outcome: 'ok' },
    { kind: 'tool', tool: 'type', duration_ms: 0, outcome: 'error' },
    { kind: 'tool', tool: 'unknown', duration_ms: 0, outcome: 'refused' },
    { kind: 'close', duration_ms: 5, outcome: 'ok' },
  ]);
});
test('caps queue, batches and session clocks, discarding stale completions', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const seen: any[] = [];
  const a = new LocalActivity(async (batch) => {
    assert.ok(batch.length <= ACTIVITY_BATCH);
    seen.push(...batch);
  });
  const finish = a.begin('old', 'click');
  a.begin('old')('ok');
  a.clear();
  finish('ok');
  a.end('old');
  for (let i = 0; i < ACTIVITY_CAPACITY + 5; i++) a.begin(String(i))('ok');
  for (let i = 0; i < ACTIVITY_CAPACITY / ACTIVITY_BATCH + 1; i++) {
    t.mock.timers.tick(ACTIVITY_INTERVAL_MS);
    await settle();
  }
  assert.equal(seen.length, ACTIVITY_CAPACITY);
  a.end('0');
  a.end(String(ACTIVITY_CAPACITY + 4));
  t.mock.timers.tick(ACTIVITY_INTERVAL_MS);
  await settle();
  assert.ok(ACTIVITY_CAPACITY > MCP_MAX_SESSIONS);
  assert.equal(seen.filter((x) => x.kind === 'close').length, 1);
  assert.equal(seen.filter((x) => x.kind === 'tool').length, 0);
});

test('losing a batch does not discard calls completed while it was in flight', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const first = Promise.withResolvers<void>();
  const batches: string[][] = [];
  const activity = new LocalActivity(async (events) => {
    batches.push(events.map((event) => event.tool!));
    if (batches.length === 1) await first.promise;
  });
  activity.begin('session', 'click')('ok');
  t.mock.timers.tick(ACTIVITY_INTERVAL_MS);
  activity.begin('session', 'navigate')('ok');
  first.reject(new Error('offline'));
  await settle();
  t.mock.timers.tick(ACTIVITY_INTERVAL_MS);
  await settle();
  assert.deepEqual(batches, [['click'], ['navigate']]);
});
