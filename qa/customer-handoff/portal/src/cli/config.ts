/** Optional Oya test configuration; portal hosting needs no control-plane credential. */
import { Oya } from '@oya-ai/browser';
import type { Portal } from '../types/index.ts';
/** Dedicated identity names never refer to a colleague's browser. */
export const PROFILE_NAMES: Record<Portal, string> = {
  availity: 'MOCKED Availity',
  carelon: 'MOCKED Carelon',
  radmd: 'MOCKED RadMD',
};
/** Resolve required settings explicitly rather than borrowing CLI credentials. */
export function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} in .env`);
  return value;
}
/** Construct the official SDK for the customer's own control plane. */
export function client(): Oya {
  return new Oya({ baseUrl: required('OYA_BASE_URL'), apiKey: required('OYA_API_KEY') });
}
/** Reject unsupported command arguments before provisioning or browser actions. */
export function portalOf(value: string | undefined): Portal {
  if (!value || !Object.hasOwn(PROFILE_NAMES, value)) throw new Error('Choose availity, carelon, or radmd');
  return value as Portal;
}
