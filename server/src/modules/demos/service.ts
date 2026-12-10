/**
 * Starts a canned demo in a staff admin's own Oya desktop browser and reports
 * on it. The run goes through the ordinary background-run path, so on a desktop
 * it opens a tab of its own and closes it when done; the mock login is saved on
 * the browser's profile first, so the agent signs in without ever seeing it.
 */
import { HttpError } from '../../platform/errors.ts';
import { Status } from '../../platform/http-status.ts';
import { showcaseTask } from './showcase.ts';
import { DEMOS, runData, type Demo, type MockLogin } from './cases.ts';
import { DESKTOP_PROVIDER, MAX_DEMO_RUNS } from './constants.ts';

/** A profile reference. */
export interface PersonaRef {
  /** The profile's id. */
  id: string;
}

/** A site login to save. */
export interface SiteLogin {
  /** The username. */
  username: string;
  /** The password. */
  password: string;
}

/** A started run's public view: demos read its id. */
export interface RunView {
  /** The run's id, which the page polls. */
  id: string;
}

/** A connected browser as the registry holds it: only what demos read. */
export interface LiveBrowser {
  /** The key that connected it. */
  apiKey: string;
  /** Where it runs: demos want the desktop app. */
  provider: string;
  /** The profile it runs as, when it has one. */
  persona?: PersonaRef | null;
  /** Its name, shown in the picker. */
  name?: string;
}

/** What the demo service is built from. */
export interface DemoDeps {
  /** Every connected browser by id. */
  browsers: () => Iterable<[string, LiveBrowser]>;
  /** The digests of a user's own keys. */
  keyDigestsOf: (userId: string) => Promise<Set<string>>;
  /** A key's digest, as keys are stored. */
  digest: (key: string) => string;
  /** The profile a key falls back to when its browser names none. */
  defaultPersona: (apiKey: string) => string;
  /** Saves a site login on a profile. */
  saveLogin: (personaId: string, host: string, login: SiteLogin) => Promise<unknown>;
  /** Saves where a site's sign-in code comes from on a profile. */
  saveFactor: (personaId: string, host: string, factor: MockLogin['factor']) => Promise<unknown>;
  /** Starts the prompt as a background run, returning the run's public view. */
  startRun: (
    apiKey: string,
    browserId: string,
    prompt: string,
    data: Record<string, unknown>,
    showcaseOrigin?: string,
  ) => Promise<RunView>;
  /** A run's public view under its key, or undefined. */
  getRun: (apiKey: string, runId: string) => Promise<unknown>;
}

/** Who started a run, so only they can poll it. */
interface Started {
  /** The admin who started it. */
  userId: string;
  /** The key the run is filed under. */
  apiKey: string;
}

/** The demo service: lists, starts and reports on demo runs. */
export class DemoService {
  /** Runs started here, oldest first. */
  private readonly started = new Map<string, Started>();

  /** Its collaborators, from the composition root. */
  private readonly deps: DemoDeps;

  /** Takes its collaborators from the composition root. */
  constructor(deps: DemoDeps) {
    this.deps = deps;
  }

  /** The demos and the admin's own connected desktop browsers. */
  async catalog(userId: string) {
    const demos = Object.entries(DEMOS).map(([id, d]) => ({ id, label: d.label, summary: d.summary, mock: d.mock }));
    const browsers = (await this.desktops(userId)).map(([id, b]) => ({ id, name: b.name || id }));
    return { demos, browsers };
  }

  /** Starts `demoId` in `browserId`; 404 for an unknown demo or a browser that is not the admin's desktop. */
  async start(userId: string, demoId: string, browserId: string) {
    if (!Object.hasOwn(DEMOS, demoId)) throw new HttpError(Status.NOT_FOUND, 'No such demo');
    const browser = (await this.desktops(userId)).find(([id]) => id === browserId)?.[1];
    if (!browser) throw new HttpError(Status.NOT_FOUND, 'That Oya desktop browser is not connected to your account');
    const demo = DEMOS[demoId];
    await this.saveLogin(browser, demo);
    const run = await this.deps.startRun(browser.apiKey, browserId, demo.prompt, runData(demo));
    this.remember(run.id, { userId, apiKey: browser.apiKey });
    return run;
  }

  /** Run an allowlisted example on the desktop connected by this project key. */
  async showcase(key: string, browserId: string, example: string) {
    const browser = [...this.deps.browsers()].find(([id]) => id === browserId)?.[1];
    if (browser?.provider !== DESKTOP_PROVIDER || this.deps.digest(browser.apiKey) !== this.deps.digest(key))
      throw new HttpError(Status.NOT_FOUND, 'Connect Oya Desktop to this project to run a showcase.');
    const { prompt, data, origin } = showcaseTask(example);
    return this.deps.startRun(browser.apiKey, browserId, prompt, data, origin);
  }

  /** A run this admin started, or 404. */
  async status(userId: string, runId: string) {
    const started = this.started.get(runId);
    const run = started?.userId === userId ? await this.deps.getRun(started.apiKey, runId) : undefined;
    if (!run) throw new HttpError(Status.NOT_FOUND, 'No such run');
    return run;
  }

  /** The admin's connected desktop browsers, by id. */
  private async desktops(userId: string): Promise<[string, LiveBrowser][]> {
    const mine = await this.deps.keyDigestsOf(userId);
    const all = [...this.deps.browsers()];
    return all.filter(([, b]) => b.provider === DESKTOP_PROVIDER && mine.has(this.deps.digest(b.apiKey)));
  }

  /** Saves a portal demo's login and sign-in code source on the browser's profile; a live-site demo has none. */
  private async saveLogin(browser: LiveBrowser, demo: Demo) {
    if (!demo.login) return;
    const personaId = browser.persona?.id || this.deps.defaultPersona(browser.apiKey);
    const host = new URL(demo.start).hostname;
    const { username, password, factor } = demo.login;
    await this.deps.saveLogin(personaId, host, { username, password });
    await this.deps.saveFactor(personaId, host, factor);
  }

  /** Keeps a run's starter, forgetting the oldest past the cap. */
  private remember(runId: string, started: Started) {
    this.started.set(runId, started);
    if (this.started.size > MAX_DEMO_RUNS) this.started.delete(this.started.keys().next().value as string);
  }
}
