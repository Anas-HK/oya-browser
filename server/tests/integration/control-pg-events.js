/** Exercise the indexed event reader with interleaved projects in one rolled-back PostgreSQL transaction. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

const READ = 'select oya_browser.control_read_events($1, $2, $3, $4, $5) as events';
const SIGNATURE = 'oya_browser.control_read_events(text,bigint,integer,boolean,jsonb)';
const TIMEOUT_MS = 10000;

/** Seed a separate project between events to catch leakage across either page boundary. */
async function seed(db, project) {
  const { rows } = await db.query(
    `insert into oya_browser.control_events(project,type,session_id,at,detail)
       select case when n=2 then $2::text else $1::text end, 'ready', null, n, jsonb_build_object('n', n)
       from generate_series(1,5) n order by n
       returning seq`,
    [project, randomUUID()],
  );
  return rows.map(({ seq }) => Number(seq));
}

/** Calls must stay restricted even if a deployment replaces the function in place. */
async function permissions(db) {
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const { rows } = await db.query("select has_function_privilege($1, $2, 'execute') as allowed", [role, SIGNATURE]);
    assert.equal(rows[0].allowed, role === 'service_role');
  }
}

/** Use the real service role, including its inability to read the table directly. */
async function read(db, project, after, limit, latest, ids = null) {
  const args = [project, after, limit, latest, ids && JSON.stringify(ids)];
  const { rows } = await db.query(READ, args);
  return rows[0].events;
}

/** The newest page reverses selection, while both APIs present only ascending, public fields. */
async function pages(db, project, [first, , third, fourth, last]) {
  const event = (id, at) => ({ id, project, type: 'ready', sessionId: null, at, detail: { n: at } });
  assert.deepEqual(await read(db, project, first, 2, false), [event(third, 3), event(fourth, 4)]);
  assert.deepEqual(await read(db, project, null, 2, true), [event(fourth, 4), event(last, 5)]);
  assert.deepEqual(await read(db, project, fourth, 2, true), [event(last, 5)]);
  assert.deepEqual(await read(db, project, last, 2, false), []);
  assert.deepEqual(await read(db, project, null, 0, false), []);
}

/** The internal delivery batch crosses projects and ignores page bounds, duplicates and absent IDs. */
async function deliveries(db, project, [first, other, , , last], absent) {
  const events = await read(db, project, last, 1, true, [other, absent, first, other]);
  assert.deepEqual(
    events.map((event) => event.id),
    [first, other],
  );
  assert.deepEqual(await read(db, project, null, 2, false, []), []);
  assert.deepEqual(await read(db, project, null, 2, false, [absent]), []);
}

/** Reserve an unused sequence number for the missing-event case, independent of concurrent inserts. */
async function exercise(db, project) {
  const ids = await seed(db, project);
  const { rows } = await db.query("select nextval(pg_get_serial_sequence('oya_browser.control_events','seq')) as id");
  await permissions(db);
  await db.query('set local role service_role');
  await pages(db, project, ids);
  await deliveries(db, project, ids, Number(rows[0].id));
}

/** Discard only test events and release the dedicated connection even after an assertion failure. */
export async function checkEventReads(connectionString) {
  const db = new Client({ connectionString, statement_timeout: TIMEOUT_MS, connectionTimeoutMillis: TIMEOUT_MS });
  try {
    await db.connect();
    await db.query('begin');
    await exercise(db, randomUUID());
  } finally {
    await db.end();
  }
}
