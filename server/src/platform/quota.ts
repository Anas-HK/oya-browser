/** Read admission limits without loading metrics or storage in the control plane. */
import { DEFAULT_MAX_BROWSERS } from './constants.ts';

/** A non-negative number from the environment; `false` means 0 (disabled), anything unparseable means the fallback. */
export const configuredLimit = (name: string, fallback: number) => {
  if (process.env[name] === 'false') return 0;
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v >= 0 ? v : fallback;
};

/** A single cap for every browser entry point, including reconnects and queued starts. */
export const BROWSER_QUOTA = configuredLimit('OYA_QUOTA_MAX_BROWSERS', DEFAULT_MAX_BROWSERS);
