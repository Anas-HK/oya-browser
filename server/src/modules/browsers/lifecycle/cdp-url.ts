/** Issue single-use browser tickets through the original gateway or the isolated hosted listener. */
import { getKey } from '../../../app/http.ts';
import { control } from '../../control/service.ts';
import { DEFAULT_PORT, DIRECT_CDP_ENDPOINT, DIRECT_CDP_ID } from '../constants.ts';
import { directCdpEnabled } from './cdp-route-repository.ts';

/** A projected flag can select only the known listener. Never send credentials to an operator-supplied URL. */
async function gateway(req, id: string) {
  if (DIRECT_CDP_ID.test(id) && (await directCdpEnabled())) return DIRECT_CDP_ENDPOINT;
  const host = req.headers?.host || `localhost:${process.env.PORT || DEFAULT_PORT}`;
  const scheme = req.secure || String(req.headers?.['x-forwarded-proto'] || '').includes('https') ? 'wss' : 'ws';
  return `${scheme}://${host}/connect`;
}

/** Bind each new ticket to the browser and the caller's original credential, even on an idempotent replay. */
export async function browserCdpUrl(req, id, key = getKey(req)) {
  const endpoint = await gateway(req, id);
  const ticket = await control().ticket(key, id, req.authToken || key);
  return `${endpoint}?ticket=${encodeURIComponent(ticket)}&browser=${encodeURIComponent(id)}`;
}
