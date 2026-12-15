/** Fixed trust anchors and resource bounds for the host-side updater. */
export const REPO = 'oya-browser/oya-browser';
export const ORIGIN = 'https://github.com/' + REPO + '.git';
export const API = 'https://api.github.com/repos/' + REPO;
export const STABLE = /^v(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
export const SHA = /^[0-9a-f]{40}$/;
export const PRIVATE = 0o600;
export const DIRECTORY = 0o700;
export const OUTPUT_LIMIT = 2 * 1024 * 1024;
export const PROBE_MS = 15000;
export const FETCH_MS = 180000;
export const BUILD_MS = 1800000;
export const RESTART_MS = 240000;
export const STOP_MS = 2500;
export const HOUR = '03:15';
export const CRON = '15 3 * * *';
export const BIN_PATH = '/usr/local/bin:/usr/bin:/bin:/opt/homebrew/bin';
export const WARNING =
  'Updates install stable releases and may interrupt active sessions. Back up your database, data volumes, .env and OYA_PROFILE_SECRET first. Database changes aren’t automatically reversed.';
