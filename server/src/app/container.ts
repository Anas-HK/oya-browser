/**
 * The composition root: every layered module's service is built here, once,
 * with its dependencies passed in. Nothing below app/ constructs a service or
 * reaches for a singleton; it takes what it needs in its constructor.
 *
 * Hand-wired rather than a DI library: decorator-based containers need a
 * transpiler, and the server runs its TypeScript as-is. The types check the
 * wiring instead.
 */
import { randomUUID } from 'node:crypto';
import { metrics } from '../platform/metrics.ts';
import { setUnexpectedReporter, type Asked } from '../platform/errors.ts';
import { captureUnexpected } from '../platform/sentry.ts';
import { BEARER_PREFIX_LENGTH } from '../platform/constants.ts';
import { Reporting, reportingRows } from '../modules/reporting/index.ts';
import { track } from '../modules/telemetry/index.ts';
import { fingerprint as ownerOf } from '../platform/audit.ts';
import { dataPath } from '../platform/paths.ts';
import * as proxies from '../modules/proxies/service.ts';
import * as mfa from '../modules/challenges/mfa.ts';
import * as credentials from '../modules/personas/credentials.ts';
import * as logins from '../modules/personas/cookies.ts';
import {
  GroupService,
  GroupTable,
  PersonaService,
  PersonaTable,
  type GroupRepository,
  type PersonaRepository,
} from '../modules/personas/index.ts';
import { createBilling } from '../modules/billing/index.ts';
import { DemoService, type DemoDeps, type RunView } from '../modules/demos/index.ts';
import {
  OWNER_CACHE_TTL_MS,
  claimUrl,
  getKeyOwner,
  isUnclaimedAgentKey,
  keyDigest,
  keysOf,
  ownerOfDigest,
} from '../modules/auth/service.ts';
import { registry } from '../modules/browsers/registry.ts';
import { SERVER_RUN } from '../modules/browsers/connection/constants.ts';
import { consoleUrl } from '../modules/slack/service.ts';
import * as keyConfig from '../modules/config/service.ts';
import * as usage from '../platform/usage.ts';
import * as license from '../platform/license/index.ts';
import { audit } from '../platform/audit.ts';
import * as profiles from '../modules/gateway/profiles.ts';
import { control } from '../modules/control/service.ts';
import { Erasure, erasureRows } from '../modules/erasure/index.ts';
import {
  AwsBuyerResolver,
  MarketplaceRepository,
  MarketplaceService,
  marketplaceConfig,
} from '../modules/marketplace/index.ts';

/** Registration has no dependency on Stripe or paid-access admission. */
function marketplace() {
  const aws = new AwsBuyerResolver();
  return new MarketplaceService({
    config: () => marketplaceConfig(consoleUrl()),
    resolve: (token, region) => aws.resolve(token, region),
    repository: new MarketplaceRepository(),
    now: () => Date.now(),
  });
}

/** Personas in the configured storage, taking in a personas.json left from before storage drivers. */
function personaRepository(): PersonaRepository {
  return new PersonaTable(dataPath('personas.json'));
}

/** What the persona service calls besides its repository and the groups. */
const PERSONA_MODULES = { ownerOf, proxies, mfa, credentials, logins, metrics };

/** The persona service, wired to its repository, the groups its personas leave, and the modules it calls. */
function personaService(groups: GroupRepository) {
  return new PersonaService({ repository: personaRepository(), ...PERSONA_MODULES, groups });
}

/** The persona group service, over the same group table the persona service drops members from. */
function groupService(repository: GroupRepository, personas: PersonaService) {
  return new GroupService({ repository, personas, ownerOf });
}

/** The key of every cloud browser this replica runs. */
function cloudKeys(): string[] {
  return [...registry.browsers.values()].filter((b: any) => SERVER_RUN.has(b.provider)).map((b: any) => b.apiKey);
}

/**
 * Billing, wired to who owns which key, what runs, and the license. Every
 * dependency is called late: these modules import the container back.
 */
function billing() {
  return createBilling({ ...KEYS, ...LICENSE, cloudKeys, consoleUrl: () => consoleUrl() });
}

/** Who owns a key, what its model is, and whose usage it books to. */
const KEYS = {
  ownerOf: (key: string) => getKeyOwner(key),
  keyDigest: (key: string) => keyDigest(key),
  keyDigestsOf: async (userId: string) => new Set((await keysOf(userId)).map((row) => String(row.key_hash))),
  billTo: (key: string, userId: string) => usage.billTo(key, userId),
  unclaimed: (key: string) => isUnclaimedAgentKey(key),
  stepsOfKey: async (key: string, hours: number) =>
    (await usage.history(key, { hours })).rows.reduce((sum, row) => sum + (Number(row.agent_steps) || 0), 0),
  claimUrl: (key: string) => claimUrl(key),
  ownsModel: (key: string) => Boolean(keyConfig.resolve(key).own),
  modelOf: (key: string) => keyConfig.resolve(key).model,
};

/** The self-hosted license, as billing asks it. */
const LICENSE = {
  licenseAdmit: (count: number) => license.admit(count),
  hostedDeployment: () => license.hostedDeployment(),
};

/** Reports an unexpected failure as a product event and to Sentry, so a 500 shows up where the owner looks. */
function reportUnexpected(ref: string, req: Asked, err: unknown) {
  const key = String(req.headers?.authorization || '').slice(BEARER_PREFIX_LENGTH) || null;
  const where = { ref, method: req.method || '', route: req.route?.path ?? 'middleware' };
  track.serverError(key, where);
  captureUnexpected(err, where);
}

/** Erasure of deleted projects and accounts, wired to everything that holds a project's data. */
function erasure(personas: PersonaService) {
  return new Erasure({
    ...{ store: () => control().store, rows: erasureRows, personas, settings: keyConfig, usage, profiles, audit },
    deleteProject: (userId, id) => control().updateOwnedProject(userId, id, { remove: true, stopBrowsers: true }),
  });
}

/** Build every service once, wired to its dependencies. */
export function createContainer() {
  const groupTable = new GroupTable();
  const personas = personaService(groupTable);
  // Login state stays in memory only while a browser holds one of the persona's slots.
  logins.usedBy((id) => personas.activeCount(id));
  personas.startAutosave();
  setUnexpectedReporter(reportUnexpected);
  usage.setOwnerResolver(ownerOfDigest, OWNER_CACHE_TTL_MS);
  const groups = groupService(groupTable, personas);
  return { personas, groups, demos: demoService(personas), ...accountServices(personas) };
}

/** Demo runs in an admin's desktop browser, over the registry, their keys, run starts and profile logins. */
function demoService(personas: PersonaService) {
  return new DemoService({
    browsers: () => registry.list().map((row) => [row.id, registry.get(row.id)]),
    keyDigestsOf: async (userId) => new Set((await keysOf(userId)).map((row) => row.key_hash)),
    digest: keyDigest,
    ...demoLogins(personas),
    startRun: startPromptRun,
    getRun: async (key, runId) => (await playbooks()).getRun(ownerOf(key), runId),
  });
}

/** Where a demo saves its mock login: the browser's profile, or the key's default one. */
function demoLogins(personas: PersonaService) {
  return {
    defaultPersona: (apiKey: string) => personas.defaultFor(apiKey).id,
    saveLogin: (personaId, host, login) => credentials.set(personaId, host, login),
    saveFactor: (personaId, host, factor) => mfa.set(personaId, factor, host),
  };
}

/**
 * The playbooks module, loaded when a demo first needs it: its checkpoint reads this container as it loads,
 * so importing it here up front would read the container before it exists.
 */
const playbooks = () => import('../modules/playbooks/index.ts');

/**
 * A demo run's lane. A desktop opens a new foreground tab for an `sdk-` lane instead of taking the shown one,
 * and the run never ends the lane, so that tab stays open on the result; it turns back into the person's tab
 * once the lane has been idle a while.
 */
const DEMO_LANE_PREFIX = 'sdk-demo-';

/** Starts a prompt as a background run on the path POST /browsers/:id/runs takes, in a new tab of the desktop. */
const startPromptRun: DemoDeps['startRun'] = async (key, browserId, prompt, data, showcaseOrigin) => {
  const [{ startRun, runJob }, { inLane }] = await Promise.all([
    playbooks(),
    import('../modules/browsers/connection/lane.ts'),
  ]);
  const job = { key, browserId, pb: null, prompt, data, showcaseOrigin, secrets: {}, autoHeal: true };
  const run = () => startRun(key, browserId, ({ requestHuman, onStep }) => runJob({ ...job, onStep }, requestHuman));
  return inLane(`${DEMO_LANE_PREFIX}${randomUUID()}`, run) as RunView;
};

/** Account services share composition without sharing provider-owned subscription state. */
function accountServices(personas: PersonaService) {
  const reporting = new Reporting(reportingRows, Date.now, track.localMcpConnected);
  return { billing: billing(), erasure: erasure(personas), marketplace: marketplace(), reporting };
}

/** The services the composition root provides. */
export type Container = ReturnType<typeof createContainer>;

/** The process-wide composition root. */
export const container: Container = createContainer();
