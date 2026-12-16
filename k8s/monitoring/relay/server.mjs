/** Cloud Run authenticates the dedicated Pub/Sub invoker before accepting a request here. */
import { createServer } from 'node:http';
import { deliver, message } from './relay.mjs';

/** A parse error can quote the private input. Report only the setting name. */
function configuration() {
  try {
    const value = JSON.parse(process.env.RELAY_CONFIG);
    if (valid(value)) return value;
  } catch {}
  console.error('Invalid RELAY_CONFIG. Restore the approved Secret version.');
  process.exit(1);
}

/** Accept only the allowlist shape emitted by the monitoring installer. */
function valid(value) {
  if (typeof value?.project !== 'string' || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(value.project)) return false;
  if (typeof value.number !== 'string' || !/^\d{6,20}$/.test(value.number)) return false;
  if (value.subscription !== `projects/${value.project}/subscriptions/oya-browser-incidents`) return false;
  if (!value.policies || Array.isArray(value.policies) || typeof value.policies !== 'object') return false;
  const entries = Object.entries(value.policies);
  return entries.length > 0 && entries.every(([id, key]) => /^\d+$/.test(id) && typeof key === 'string');
}

const config = configuration();
const limit = 256 * 1024;
const status = { accepted: 204, invalid: 400, failed: 503 };

/** Cap the bytes read even if no content length was supplied. */
async function read(req) {
  if (req.method !== 'POST' || req.url !== '/') return;
  const parts = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) return;
    parts.push(chunk);
  }
  return message(JSON.parse(Buffer.concat(parts).toString()), config);
}

/** Acknowledge only confirmed delivery. Pub/Sub bounds redeliveries and retains dead letters. */
async function handle(req) {
  const text = await read(req).catch(() => undefined);
  if (!text) return status.invalid;
  try {
    await deliver(text, process.env.SLACK_WEBHOOK);
    console.log(text.startsWith('TEST') ? 'monitor test delivered' : 'incident delivered');
    return status.accepted;
  } catch {
    console.error('monitor delivery failed');
    return status.failed;
  }
}

createServer(async (req, res) => res.writeHead(await handle(req)).end()).listen(Number(process.env.PORT));
