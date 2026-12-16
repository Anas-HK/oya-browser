/**
 * Starting Oya browsers: a governed one in the managed runtime, or one in an
 * Oya Cloud sandbox. Either dials in on its own once it is up.
 */
import { whenOnline } from '../socket.ts';
import { registry } from '../registry.ts';
import { WARM_CONNECT_MS } from '../constants.ts';
import { CLOUD_PROVIDER } from '../connection/constants.ts';
import { control } from '../../control/service.ts';
import { browserCdpUrl } from './cdp-url.ts';
import { prestarted, createSandbox, isConfigured as sandboxConfigured } from '../../../drivers/sandbox.ts';
import { createManaged } from '../../control/managed.ts';
import { sandboxMissing } from './sandbox-settings.ts';
import { started, starting, type Start } from './start-reply.ts';

/** What the caller is told about a sandbox browser. */
const JOIN_NOTE = 'The browser connects on its own; it appears in GET /browsers within ~90s.';

/** What the managed runtime is asked to run. */
const managedSpec = ({ req, key, persona }: Start) => ({
  apiKey: key,
  browserId: req.controlSession.id,
  persona: persona.id,
  name: req.body?.name,
  policies: req.controlSession.policies,
});

/** Starts a governed browser in the managed runtime. */
export async function launchManaged(start: Start) {
  const created = await createManaged(managedSpec(start));
  started(start, starting(start, created.browserId, { effective: created.runtime }));
}

/** What Oya Cloud is asked to launch. */
const sandboxSpec = ({ req, key, persona }: Start) => ({
  apiKey: key,
  name: req.body?.name,
  persona: persona.id,
  browserId: req.controlSession.id,
});

/**
 * Whether this caller may be handed this browser's CDP URL now: an Oya Cloud start by a signed-in
 * principal who is not a viewer, for a browser that is theirs and online. A queued start replayed by
 * the worker has no caller waiting, so it mints no ticket and answers `starting` as it always did.
 */
const drivable = ({ req, key, wanted, persona }: Start, id: string) =>
  wanted === CLOUD_PROVIDER &&
  Boolean(req.principal) &&
  req.principal.role !== 'viewer' &&
  registry.offersCdp(id, key, persona.id);

/** Whether this replica is still starting the session: false once it was cancelled or its lease moved. */
const stillStarting = (key: string, id: string) =>
  control()
    .assertProvisioning(key, id)
    .then(
      () => true,
      () => false,
    );

/** The body for a prestarted browser that is already usable: what a CDP start answers, so one request is enough. */
const ready = (start: Start, id: string, cdpUrl: string) => ({
  id,
  provider: start.wanted,
  persona: start.persona.id,
  status: 'ready',
  cdpUrl,
});

/**
 * The `ready` answer for a prestarted worker that is online within the warm wait, or null to answer
 * `starting` as before. Without it every warm start cost the caller a status poll for a browser that
 * was already there. Storing the ticket awaits, and the worker can drop, be replaced or be cancelled
 * meanwhile, so everything is checked again before the URL leaves; an unused ticket expires unseen.
 */
export async function warmStart(start: Start, id: string) {
  if (!(await whenOnline(id, start.key, WARM_CONNECT_MS)) || !drivable(start, id)) return null;
  // A ticket that cannot be stored must not fail a start whose browser is up: the caller polls instead.
  const cdpUrl = await browserCdpUrl(start.req, id).catch(() => null);
  return cdpUrl && (await stillStarting(start.key, id)) && drivable(start, id) ? ready(start, id, cdpUrl) : null;
}

/** Oya browsers dial in on their own once the sandbox is up; a prestarted one may be ready already. */
export async function launchSandbox(start: Start) {
  if (!sandboxConfigured(start.key)) return sandboxMissing(start.res, start.key);
  const created = await createSandbox(sandboxSpec(start));
  const warm = prestarted(created) ? await warmStart(start, created.browserId) : null;
  started(start, warm ?? starting(start, created.browserId, { note: JOIN_NOTE }));
}
