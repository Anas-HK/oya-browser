/** Exercise admission against competing transactions in the isolated PostgreSQL contract database. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

const TIMEOUT_MS = 10000;
const HOLD_MS = 1500;
const BEGIN = 'select oya_browser.control_begin($1, $2, $3) as fence';
const FLIGHT = 'select in_flight from oya_browser.control_gates where id = $1';

/** The contract test owns only this gate, independent of application sessions. */
async function seed(db, id) {
  await db.query(
    "insert into oya_browser.control_gates(id,state,mode,owner,fence) values ($1,'ready','agent','replica',2)",
    [id],
  );
}

/** A missing gate is ungated. A mismatched owner must never look missing. */
async function checkOwner(db, id) {
  assert.equal((await db.query(BEGIN, [randomUUID(), null, 'replica'])).rows[0].fence, null);
  for (const owner of [null, 'elsewhere']) await assert.rejects(db.query(BEGIN, [id, null, owner]), /control_paused/);
  assert.equal((await db.query(FLIGHT, [id])).rows[0].in_flight, 0);
}

/** An unowned gate admits agents only while ready, even when the caller has no instance id. */
async function checkState(db, id) {
  await db.query('begin');
  await db.query("update oya_browser.control_gates set owner=null, state='stopped' where id=$1", [id]);
  await assert.rejects(db.query(BEGIN, [id, null, null]), /control_paused/);
  await db.query('rollback');
  await db.query('begin');
  await db.query('update oya_browser.control_gates set owner=null where id=$1', [id]);
  assert.equal((await db.query(BEGIN, [id, null, null])).rows[0].fence, '2');
  await db.query('rollback');
}

/** A stale release cannot settle the current command, and a rollback cannot leak a slot. */
async function checkFence(db, id) {
  await db.query('begin');
  const result = await db.query(BEGIN, [id, null, 'replica']);
  assert.equal(result.rows[0].fence, '2');
  await db.query('select oya_browser.control_finish($1, 1)', [id]);
  assert.equal((await db.query(FLIGHT, [id])).rows[0].in_flight, 1);
  await db.query('rollback');
  assert.equal((await db.query(FLIGHT, [id])).rows[0].in_flight, 0);
}

/** Observe the actual database lock before releasing it, regardless of client scheduling. */
async function waitForBlock(locker, pid) {
  const deadline = performance.now() + TIMEOUT_MS;
  while (performance.now() < deadline) {
    const { rows } = await locker.query('select pg_backend_pid() = any(pg_blocking_pids($1)) as waiting', [pid]);
    if (rows[0].waiting) return;
  }
  assert.fail('admission never waited on the gate');
}

/** A waiting agent must see the takeover, and a waiting human must still hold a live lease. */
async function checkWait(locker, other, id, actor) {
  await locker.query('begin');
  await locker.query(FLIGHT + ' for update', [id]);
  const pending = other.query(BEGIN, [id, actor, 'replica']).catch((error) => error);
  try {
    await waitForBlock(locker, other.processID);
    if (actor === null) await locker.query("update oya_browser.control_gates set mode='paused' where id=$1", [id]);
    else await waitPastExpiry(locker, id);
    await locker.query('commit');
  } finally {
    await locker.query('rollback');
    assert.match((await pending).message ?? '', /control_paused/);
  }
  assert.equal((await locker.query(FLIGHT, [id])).rows[0].in_flight, 0);
}

/** Use the database's own deadline so the lock spans expiry without changing the row version. */
async function waitPastExpiry(db, id) {
  const expiry = 'to_timestamp(expires_at / 1000.0)';
  const { rows } = await db.query(
    `select ${expiry} > clock_timestamp() as live, pg_sleep_until(${expiry}) from oya_browser.control_gates where id=$1`,
    [id],
  );
  assert.ok(rows[0].live, 'the human lease must still be live when the command blocks');
}

/** Publish the lease first so the other transaction sees a valid holder before it blocks. */
async function humanGate(db, id) {
  await db.query(
    `update oya_browser.control_gates set mode='human', holder='operator',
      expires_at = (extract(epoch from clock_timestamp()) * 1000)::bigint + $2 where id=$1`,
    [id, HOLD_MS],
  );
}

/** Test the migration on two bounded, independent connections and remove only the test row. */
export async function checkCommandGates(connectionString) {
  const connect = () =>
    new Client({ connectionString, statement_timeout: TIMEOUT_MS, connectionTimeoutMillis: TIMEOUT_MS });
  const locker = connect();
  const other = connect();
  try {
    await locker.connect();
    await other.connect();
    await exercise(locker, other, randomUUID());
  } finally {
    await Promise.all([locker.end(), other.end()]);
  }
}

/** Keep ownership of the gate through rollback, failed assertions and successful runs. */
async function exercise(locker, other, id) {
  await seed(locker, id);
  try {
    await checkOwner(locker, id);
    await checkState(locker, id);
    await checkFence(locker, id);
    await checkWait(locker, other, id, null);
    await humanGate(locker, id);
    await checkWait(locker, other, id, 'operator');
  } finally {
    await locker.query('rollback');
    await locker.query('delete from oya_browser.control_gates where id=$1', [id]);
  }
}
