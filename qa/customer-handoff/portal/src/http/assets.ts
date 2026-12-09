/** Typed portal implementation; fixture behavior remains local. */
import type { Response } from '../types/index.ts';
/** Read only local fixture assets; reject paths outside the asset directory. */
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { ASSET_TYPES, Status } from '../core/constants.ts';

/** Return an asset and its media type, or null for an unknown filename. */
export async function assetOf(path: string) {
  const name = path.replace('/mock/assets/', '');
  const type = ASSET_TYPES[extname(name)];
  if (!/^[a-z0-9.-]+$/i.test(name) || !type) return null;
  const body = await readFile(new URL(`../../public/assets/${name}`, import.meta.url)).catch(() => null);
  return body ? { body, type } : null;
}

/** Serve a captured image or local stylesheet without proxying production. */
export async function serveAsset(res: Response, path: string) {
  const asset = await assetOf(path);
  res.writeHead(asset ? Status.OK : Status.NOT_FOUND, {
    'content-type': asset?.type || 'text/plain',
    'x-content-type-options': 'nosniff',
  });
  res.end(asset?.body || 'Mock asset not found');
}
