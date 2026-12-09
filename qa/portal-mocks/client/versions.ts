// Checks your Oya server and the installed SDK against the release these scripts are built for.
// An older one still works: this says what behaves differently, and how to update.  node versions.ts
import './env.ts';
import { readFile } from 'node:fs/promises';

/**
 * The first release with what the scripts rely on: reading an emailed code sent during sign-in, Carelon's username-first page, and recording
 * dropdowns correctly (server).
 */
export const MIN_VERSION = '1.0.128';

/** Where the SDK talks to when OYA_BASE_URL is not set. */
const DEFAULT_SERVER = 'https://oyabrowser.com';

/** -1, 0 or 1 as `a` is older than, equal to or newer than `b` ("1.0.9" < "1.0.10"). */
function compare(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if ((x?.[i] ?? 0) !== (y?.[i] ?? 0)) return (x?.[i] ?? 0) < (y?.[i] ?? 0) ? -1 : 1;
  return 0;
}

/** The release the server reports on /api/health; empty when it reports none (servers before 1.0.129). */
async function serverVersion(server: string): Promise<string> {
  const health = (await (await fetch(`${server}/api/health`)).json()) as { version?: string };
  return health.version ?? '';
}

/** The version of @oya-ai/browser that Node actually loads. */
async function sdkVersion(): Promise<string> {
  const entry = new URL(import.meta.resolve('@oya-ai/browser'));
  const pkg = new URL('../package.json', entry); // dist/index.js -> package.json
  return (JSON.parse(await readFile(pkg, 'utf8')) as { version: string }).version;
}

const server = process.env.OYA_BASE_URL || DEFAULT_SERVER;
const [serverAt, sdkAt] = await Promise.all([serverVersion(server), sdkVersion()]);
const serverOk = serverAt !== '' && compare(serverAt, MIN_VERSION) >= 0;
const serverUnknown = serverAt === '';
const sdkOk = compare(sdkAt, MIN_VERSION) >= 0;

// Lines start with "ok:" or "old:" so the demo can color them; an older release still runs.
if (serverOk) console.log(`ok: Oya server ${serverAt} at ${server}`);
else if (serverUnknown) {
  // Servers only started reporting their release in 1.0.129, so no answer is not proof of an old one.
  console.log(
    `unknown: Oya server at ${server} does not report its release, so this cannot tell whether it has ${MIN_VERSION}.`,
  );
  console.log("If RadMD's emailed code is missed or Carelon's sign-in fails, update the server.");
} else {
  console.log(`old: Oya server ${serverAt} at ${server}: ${MIN_VERSION} fixes the points below.`);
  console.log('RadMD: its emailed sign-in code is missed, so the demo skips RadMD until the server is updated.');
  console.log(
    'Carelon: the username-only page can go unrecognised, so sign-in may fail (RadMD and Availity are fine).',
  );
  console.log(
    'Playbooks: a dropdown can be recorded against the wrong field; a replay then heals that step with the agent.',
  );
  console.log('Ask whoever deploys your Oya server to update it.');
}
if (sdkOk) console.log(`ok: Oya SDK @oya-ai/browser ${sdkAt}`);
else {
  console.log(`old: Oya SDK @oya-ai/browser ${sdkAt}: these scripts are built for ${MIN_VERSION}.`);
  console.log('Update with: npm update @oya-ai/browser');
}
