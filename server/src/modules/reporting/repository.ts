/** Durable, conditional writes arbitrate daily admission and revocation across replicas. */
import { getConnection, type Row } from '../../platform/storage/index.ts';
import { PAGE } from './constants.ts';

const DESKTOP = 'desktop_reporting';
const SERVERS = 'registered_servers';

/** The first report or a staff stop can create the installation. Neither overwrites the other. */
async function ensure(id: string) {
  await getConnection().upsert(DESKTOP, [{ id, last_day: '', stopped_at: null, stopped_by: null, reason: null }]);
}

/** A conditional write gives exactly one receiver permission to enqueue today's event. */
export async function admit(id: string, day: string, yesterday: string) {
  await ensure(id);
  const db = getConnection();
  const won = await db.update(DESKTOP, { id, stopped_at: null, last_day: { lte: yesterday } }, { last_day: day });
  const [row] = await db.select(DESKTOP, { id });
  return { stopped: !!row.stopped_at, fresh: !!won };
}

/** Detailed events must also honor stops issued before an installation first reports. */
export async function stopped(id: string) {
  const [row] = await getConnection().select(DESKTOP, { id });
  return !!row?.stopped_at;
}

/** A repeat stop preserves the original support decision even across simultaneous requests. */
export async function suppress(id: string, actor: string, reason: string, now: string) {
  await ensure(id);
  return getConnection().update(DESKTOP, { id, stopped_at: null }, { stopped_at: now, stopped_by: actor, reason });
}

/** No caller may replace another operator's registration or revive a revoked credential. */
export async function register(row: Row) {
  await getConnection().upsert(SERVERS, [row]);
  const [created] = await getConnection().select(SERVERS, { id: row.id });
  if (created?.digest !== row.digest) return false;
  // The hosted database cascades deletes. Also close a late insert on embedded stores.
  if (await profile(String(row.user_id))) return true;
  await getConnection().delete(SERVERS, { id: row.id, digest: row.digest });
  return false;
}

/** A confirmed account owns its registrations. Never return the digest to the console. */
export async function list(user_id?: string) {
  const rows = await getConnection().select(SERVERS, user_id ? { user_id } : {}, {
    order: ['created_at', 'desc'],
    // Concurrent creations can cross the admission threshold. Owners must see every revocable row.
    ...(user_id ? {} : { limit: PAGE }),
  });
  return rows.map((row) => visible(row, !user_id));
}

/** Explicit allowlist excludes both the credential digest and the account id on owner reads. */
function visible(row: Row, staff: boolean) {
  const { id, name, version, browsers, last_seen, revoked_at } = row;
  return { id, name, version, browsers, last_seen, revoked_at, ...(staff && { operator: row.user_id }) };
}

/** The operator email is looked up from the current profile, never stored twice. */
export async function profile(id: string) {
  return (await getConnection().select('profiles', { id }))[0];
}

/** Only the registering account may stop a credential. Repeat requests are safe. */
export async function revoke(id: string, user_id: string, now: string) {
  const db = getConnection();
  await db.update(SERVERS, { id, user_id, revoked_at: null }, { revoked_at: now });
  return !!(await db.select(SERVERS, { id, user_id })).length;
}

/** Keep Admin current even if an older sample arrives late. Only a live credential can resolve its registration. */
export async function sample(digest: string, version: string, browsers: number, now: string) {
  const db = getConnection();
  const where = { digest, revoked_at: null };
  const values = { version, browsers, last_seen: now };
  if (!(await db.update(SERVERS, { ...where, last_seen: null }, values)))
    await db.update(SERVERS, { ...where, last_seen: { lte: now } }, values);
  const [live] = await db.select(SERVERS, where);
  return typeof live?.id === 'string' ? live.id : null;
}
