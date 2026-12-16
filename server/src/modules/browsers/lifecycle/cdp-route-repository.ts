/** Read the optional routing decision at issuance so a rollback never has to close active sockets. */
import { readFile } from 'node:fs/promises';

/** Only the exact opt-in enables direct tickets. A missing or unreadable projection preserves the old route. */
export async function directCdpEnabled(): Promise<boolean> {
  const file = process.env.OYA_CDP_ROUTE_FILE;
  if (!file) return false;
  return (await readFile(file, 'utf8').catch(() => '')) === 'direct';
}
