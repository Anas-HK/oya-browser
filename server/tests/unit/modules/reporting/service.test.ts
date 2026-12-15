/** Reporting admission and revocation against the real disposable SQLite repository. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Reporting, reportingRows } from '../../../../src/modules/reporting/index.ts';
import { issue, claimDetails } from '../../../../src/modules/pairing/service.ts';
import { getConnection } from '../../../../src/platform/storage/index.ts';
import { deleteUserRows } from '../../../../src/modules/erasure/repository.ts';

const events: any[] = [];
let now = Date.UTC(2026, 11, 11);
const checkins: unknown[] = [];
const service = new Reporting(reportingRows, () => now, {
  localActivity: () => {},
  localMcpConnected: (...e) => events.push(e),
  registeredServerCheckedIn: (...e) => checkins.push(e),
});
const data = { version: '1.0.370', browsers: 3 };

test('one winner per installation UTC day even across concurrent requests', async () => {
  const id = randomUUID();
  await Promise.all(Array.from({ length: 10 }, () => service.desktop({ id })));
  assert.deepEqual(events, [[id, null]]);
  now += 86400000;
  await service.desktop({ id });
  assert.equal(events.length, 2);
});

test('preemptive stops survive retries and retain their first support decision', async () => {
  const id = randomUUID();
  assert.deepEqual(await service.stop('staff', { id, reason: 'requested' }), { id, changed: true });
  assert.equal((await service.stop('replacement', { id, reason: 'retry' })).changed, false);
  assert.deepEqual(await service.desktop({ id: id.toUpperCase() }), { stopped: true });
  const [saved] = await getConnection().select('desktop_reporting', { id });
  assert.deepEqual([saved.last_day, saved.stopped_by, saved.reason], ['', 'staff', 'requested']);
  assert.equal(
    events.some((e) => e[0] === id),
    false,
  );
});

test('only a live single-use pairing can convey an expiring account assertion', async () => {
  const user = 'verified';
  await getConnection().upsert('profiles', [{ id: user, email: 'tester@example.org' }]);
  const { code } = issue('project');
  service.attach(user, { code });
  assert.throws(() => service.attach('other', { code }));
  const proof = 'Bearer ' + claimDetails(code)!.reportingProof;
  assert.equal(claimDetails(code), null);
  assert.throws(() => service.attach(user, { code }));
  await service.desktop({ id: randomUUID() }, proof);
  assert.equal(events.at(-1)[1], user);
  await service.desktop({ id: randomUUID() }, 'Bearer project');
  assert.equal(events.at(-1)[1], null);
  now += 31 * 86400000;
  await service.desktop({ id: randomUUID() }, proof);
  assert.equal(events.at(-1)[1], null);
});

test('issued credentials show once, identify only their registration, and revoke immediately', async () => {
  const id = randomUUID(),
    name = 'Build cluster';
  await getConnection().upsert('profiles', [{ id: 'owner' }]);
  const { credential } = await service.register('owner', { id, name });
  const headers = 'Bearer ' + credential;
  assert.equal((await service.list('owner'))[0].last_seen, null);
  assert.deepEqual(await service.list('other'), []);
  assert.ok(!JSON.stringify(await service.list('owner')).includes('operator'));
  assert.ok(!JSON.stringify(await getConnection().select('registered_servers', {})).includes(credential));
  await assert.rejects(service.register('other', { id, name }), { status: 409 });
  await assert.rejects(service.revoke('other', { id }), { status: 404 });
  assert.deepEqual(await service.heartbeat(data, headers), { stopped: false });
  const [seen] = await service.list();
  assert.deepEqual([seen.name, seen.operator, seen.browsers, seen.version], [name, 'owner', 3, data.version]);
  assert.ok(!('digest' in seen));
  await service.revoke('owner', { id });
  assert.deepEqual(await service.heartbeat({ ...data, browsers: 22 }, headers), { stopped: true });
  assert.equal((await service.list('owner'))[0].browsers, 3);
  await deleteUserRows('owner');
  assert.deepEqual(await service.list('owner'), []);
});

test('counts authenticated snapshots, including idle repeats, without regressing Admin or accepting revoked reports', async () => {
  const owner = 'snapshot-owner',
    id = randomUUID(),
    idle = { ...data, browsers: 0 };
  await getConnection().upsert('profiles', [{ id: owner }]);
  const { credential } = await service.register(owner, { id, name: 'Private server' });
  const auth = 'Bearer ' + credential;
  const start = checkins.length;
  const clock = new Date(now).toISOString();
  await service.heartbeat(idle, auth);
  await service.heartbeat(idle, auth);

  const [last] = await service.list(owner);
  assert.deepEqual([last.last_seen, last.browsers], [clock, 0]);
  await assert.rejects(service.heartbeat({ ...data, id: randomUUID() }, auth), { status: 400 });
  await assert.rejects(service.heartbeat(data, 'Bearer invalid'), { status: 401 });
  await service.revoke(owner, { id });
  assert.deepEqual(await service.heartbeat(data, auth), { stopped: true });
  assert.deepEqual(checkins.slice(start), [
    [id, idle, clock],
    [id, idle, clock],
  ]);
  await deleteUserRows(owner);
});

test('preserves intake time when the older report completes last', async () => {
  const owner = 'concurrent-owner',
    id = randomUUID();
  await getConnection().upsert('profiles', [{ id: owner }]);
  const { credential } = await service.register(owner, { id, name: 'Concurrent server' });
  const auth = 'Bearer ' + credential;
  const wait = Promise.withResolvers<void>();
  const samples: unknown[] = [];
  let clock = now;
  const repo = {
    ...reportingRows,
    async sample(...args: Parameters<typeof reportingRows.sample>) {
      if (args[2] === data.browsers) await wait.promise;
      return reportingRows.sample(...args);
    },
  };
  const reporter = new Reporting(repo, () => clock, {
    localActivity: () => {},
    localMcpConnected: () => {},
    registeredServerCheckedIn: (...event) => samples.push(event),
  });
  const older = reporter.heartbeat(data, auth);
  clock++;
  const newer = { ...data, browsers: 0 };
  await reporter.heartbeat(newer, auth);
  wait.resolve();
  await older;
  const latest = new Date(clock).toISOString();
  assert.deepEqual(samples, [
    [id, newer, latest],
    [id, data, new Date(now).toISOString()],
  ]);
  const [last] = await reporter.list(owner);
  assert.deepEqual([last.last_seen, last.browsers], [latest, 0]);
  await deleteUserRows(owner);
});

test('rejects attempts to submit extra identity, page or licensing fields', async () => {
  const id = randomUUID();
  await assert.rejects(service.desktop({ id, user: 'fake' }), { status: 400 });
  await assert.rejects(service.desktop({ id: 'bad' }), { status: 400 });
  await assert.rejects(service.heartbeat({ ...data, url: 'bad' }), { status: 400 });
  await assert.rejects(service.heartbeat(data), { status: 401 });
  await assert.rejects(service.register('user', { id, name: '  ' }), { status: 400 });
  await assert.rejects(service.stop('user', { id, reason: ' ' }), { status: 400 });
});

test('an in-flight registration cannot recreate an erased operator’s server', async () => {
  await getConnection().upsert('profiles', [{ id: 'erased' }]);
  await deleteUserRows('erased');
  await assert.rejects(service.register('erased', { id: randomUUID(), name: 'Late' }), { status: 409 });
  assert.deepEqual(await service.list('erased'), []);
});

test('concurrent registrations at the capacity boundary are all visible to the owner', async () => {
  const user_id = 'boundary';
  await getConnection().upsert('profiles', [{ id: user_id }]);
  const existing = Array.from({ length: 99 }, () => ({ id: randomUUID(), user_id, name: 'Existing' }));
  await getConnection().upsert('registered_servers', existing);
  const ids = [randomUUID(), randomUUID()];
  await Promise.all(ids.map((id) => service.register(user_id, { id, name: 'New' })));
  const visible = await service.list(user_id);
  for (const id of ids) assert.ok(visible.some((row) => row.id === id));
});

test('activity checks suppression independently of daily counts and never accepts untrusted fields', async () => {
  const received: unknown[] = [];
  const reporter = new Reporting(reportingRows, () => now, {
    localActivity: (id, user, batch) => received.push([id, user, batch.events]),
    localMcpConnected: () => {},
    registeredServerCheckedIn: () => {},
  });
  const id = randomUUID(),
    user = 'activity-account';
  await getConnection().upsert('profiles', [{ id: user }]);
  const { code } = issue('key');
  reporter.attach(user, { code });
  const proof = 'Bearer ' + claimDetails(code)!.reportingProof;
  const event = { kind: 'tool', tool: 'click', duration_ms: 0, outcome: 'ok' };
  const batch = { id, version: '1.0.374', platform: 'win32', events: [event] };
  assert.deepEqual(await reporter.activity(batch), { stopped: false });
  await reporter.desktop({ id });
  await reporter.activity(batch, proof);
  await reporter.activity(batch, 'Bearer unverified');
  for (const bad of [
    { ...batch, url: 'private' },
    { ...batch, platform: 'host' },
    { ...batch, version: 'secret' },
    { ...batch, events: [event, { ...event, tool: '__proto__' }] },
    { ...batch, events: [{ ...event, args: 'private' }] },
    { ...batch, events: [] },
  ]) {
    await assert.rejects(reporter.activity(bad), { status: 400 });
  }
  await reporter.stop('support', { id, reason: 'requested' });
  assert.deepEqual(await reporter.activity(batch, proof), { stopped: true });
  assert.deepEqual(received, [
    [id, null, [event]],
    [id, user, [event]],
    [id, null, [event]],
  ]);
});
