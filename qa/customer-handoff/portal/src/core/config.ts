/** core: config responsibilities. */
import type { Portal } from '../types/index.ts';
import { DEFAULT_PORT, DEFAULT_SESSION_MINUTES, PASSWORD_ATTEMPTS } from './constants.ts';
/** Wrong passwords before an account locks. */
export const MAX_FAILS = PASSWORD_ATTEMPTS;
/** Minutes a signed-in session lasts without activity. */
export const SESSION_MIN = Number(process.env.MOCK_SESSION_MIN) || DEFAULT_SESSION_MINUTES;
/** The port the mocks listen on, and each portal's origin on it. */
export const PORT = Number(process.env.MOCK_PORT) || DEFAULT_PORT;
/** Origins are explicit so a deployed mock never redirects to the wrong machine. */
export const ORIGINS = {
  availity: process.env.AVAILITY_MOCK_URL || `http://availity.mock.localhost:${PORT}`,
  radmd: process.env.RADMD_MOCK_URL || `http://radmd.mock.localhost:${PORT}`,
  carelon: process.env.CARELON_MOCK_URL || `http://providerportal.mock.localhost:${PORT}`,
};
/** Match only configured portal hostnames. */
export const HOSTS = Object.fromEntries(Object.entries(ORIGINS).map(([key, value]) => [key, new URL(value).hostname]));
/** The portal origin is shared by links and local SSO handoffs. */
export const origin = (portal: Portal) => ORIGINS[portal].replace(/\/$/, '');
