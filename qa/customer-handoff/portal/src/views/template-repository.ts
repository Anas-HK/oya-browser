/** Read template assets once; handlers never access the filesystem. */
import { readFileSync } from 'node:fs';
/** Templates are immutable runtime assets and safe to cache by their internal name. */
const cache = new Map<string, string>();
/** Accept only internal template identifiers, never filesystem paths from a request. */
export function templateSource(name: string): string {
  if (!/^[a-zA-Z0-9-]+$/.test(name)) throw new Error('Invalid template name');
  const cached = cache.get(name);
  if (cached !== undefined) return cached;
  const source = readFileSync(new URL(`./templates/${name}.html`, import.meta.url), 'utf8');
  cache.set(name, source);
  return source;
}
