/** Default-on local MCP measurements. No tool arguments, results or page data enter this path. */
import { randomUUID } from 'node:crypto';
import type { AppServices } from '../app/services.ts';
import { JsonFile } from '../app/json-file.ts';
import { DEFAULT_SERVER_URL } from '../app/constants.ts';
import { desktopRuntime } from '../app/runtime.ts';
import { accountOf } from '../app/saved-accounts.ts';
import { SealedJson } from '../chatgpt/credential-store.ts';
import { LocalActivity } from './activity.ts';
import { usageReporter, type McpActivity } from './usage.ts';
import * as C from './constants.ts';

/** Only the main process can display the disclosure or read the sealed proof. */
type Deps = Pick<AppServices, 'electron' | 'config' | 'governance'>;
/** Persistent installation state is independent of sign-in and the local port secret. */
interface State {
  /** Random support reference. */ id: string;
  /** Last disclosure presented. */ notice?: string;
  /** Last acknowledged UTC date. */ day?: string;
  /** Staff suppression survives restarts. */ stopped?: boolean;
}
/** A sealed ticket grants no workspace access and cannot outlive a workspace change. */
interface Ticket {
  /** Local binding, never transmitted. */ workspace: string;
  /** Issued only by the hosted dashboard's verified account session. */ proof: string;
}

/** Validate the support reference before including it in a mail link. */
function initial(file: JsonFile<State>): State {
  let saved = file.readExisting();
  if (saved === undefined) {
    file.write({ id: randomUUID() });
    saved = file.readExisting();
  }
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
  return typeof saved?.id === 'string' && uuid.test(saved.id) ? saved : { id: '' };
}

/** One reporter for the process, including all normal desktop windows. */
export class LocalReporting {
  /** Session clocks and batches belong to one workspace at a time. */
  private readonly buffer = new LocalActivity((events) => this.sendActivity(events));
  /** Desktop dependencies stay local to the main process. */ private readonly deps: Deps;
  /** Persisted acknowledgement prevents retries across restarts. */ private readonly file: JsonFile<State>;
  /** Credentials never enter config or renderer IPC. */ private readonly ticket: SealedJson<Ticket>;
  /** One date and identity per installation. */ private readonly state: State;
  /** SDK with a replaceable transport for offline tests. */ private readonly client: ReturnType<typeof usageReporter>;
  /** A pending dialog never blocks an agent request. */ private notice?: Promise<void>;
  /** Parallel initializations share the same attempt. */ private active?: Promise<void>;
  /** Shutdown cancels pending work. */ private readonly close = new AbortController();
  /** Invalidate pending associations before switching accounts. */ private epoch = 0;
  /** Limit reconnect attempts while offline. */ private retryAt = 0;

  /** Construct only for desktops that offer the local port. */
  constructor(deps: Deps, file: JsonFile<State>, send = fetch) {
    this.deps = deps;
    this.file = file;
    const { app, safeStorage } = deps.electron;
    this.ticket = new SealedJson(app.getPath('userData'), C.REPORT_PROOF_FILE, safeStorage);
    this.client = usageReporter(send);
    this.state = initial(file);
  }

  /** No further timing work is accepted after support suppression or shutdown. */
  get activity() {
    if (this.state.id && !this.state.stopped && this.eligible()) return this.buffer;
    return undefined;
  }

  /** Changing a workspace clears attribution even if a previous proof was still valid. */
  bind(proof?: unknown): void {
    this.epoch++;
    this.buffer.clear();
    try {
      this.ticket.clear();
      const workspace = this.workspace();
      if (workspace && typeof proof === 'string' && !this.state.stopped) this.ticket.save({ workspace, proof });
    } catch {
      // An unavailable keychain does not block sign-in.
    }
  }

  /** Only an exact match for the hosted workspace can use a dashboard proof. */
  private workspace(): string {
    const config = this.deps.config.values;
    return config.apiKey && !config.signedOut && config.serverUrl === DEFAULT_SERVER_URL ? accountOf(config) : '';
  }

  /** No project key or server address is included in a report. */
  private proof() {
    const ticket = this.ticket.load();
    return ticket?.workspace && ticket.workspace === this.workspace() ? ticket.proof : undefined;
  }

  /** Stop in-flight I/O and ignore a late response to the first notice. */
  stop() {
    this.close.abort();
    this.buffer.clear();
  }

  /** Called only after an authenticated initialization response was flushed. */
  connected() {
    if (!this.active)
      this.active = this.report()
        .catch(() => {})
        .finally(() => {
          this.active = undefined;
        });
    return this.active;
  }

  /** Managed and cloud runtimes never show the notice or send usage. */
  private eligible() {
    return !this.deps.governance.configuration && desktopRuntime(this.deps.config) && !this.close.signal.aborted;
  }

  /** Even a previous daily acknowledgement cannot skip a new disclosure. */
  private async ready() {
    if (!this.state.id || !this.eligible() || this.state.stopped) return false;
    const epoch = this.epoch;
    if (this.state.notice !== C.REPORT_NOTICE) await this.show();
    return this.eligible() && !this.state.stopped && this.state.notice === C.REPORT_NOTICE && epoch === this.epoch;
  }

  /** Keep the original active-installation event independent of the new stream. */
  private async report() {
    const day = new Date().toISOString().slice(0, C.REPORT_DAY_LENGTH);
    const epoch = this.epoch;
    if (!(await this.ready()) || epoch !== this.epoch || this.state.day === day || Date.now() < this.retryAt) return;
    this.retryAt = Date.now() + C.REPORT_RETRY_MS;
    await this.deliver(day);
  }

  /** A fresh proof is resolved only after the notice, and never stored in the queue. */
  private async sendActivity(events: McpActivity[]) {
    const epoch = this.epoch;
    if (!(await this.ready()) || epoch !== this.epoch) return;
    const version = this.deps.electron.app.getVersion();
    const batch = { id: this.state.id, platform: process.platform, version, events };
    const signal = AbortSignal.any([this.close.signal, AbortSignal.timeout(C.REPORT_TIMEOUT_MS)]);
    const result = await this.client.activity(batch, signal, this.proof());
    if (result.stopped === true) this.suppress();
  }

  /** A concurrent acknowledgement cannot undo a staff decision. */
  private suppress() {
    this.state.stopped = true;
    this.file.write(this.state);
    this.bind();
  }

  /** A failed send creates no backlog. Only a staff stop disables future sends. */
  private async deliver(day: string) {
    const signal = AbortSignal.any([this.close.signal, AbortSignal.timeout(C.REPORT_TIMEOUT_MS)]);
    const { stopped } = await this.client.desktop(this.state.id, signal, this.proof());
    if (typeof stopped !== 'boolean') return;
    if (stopped) return this.suppress();
    this.state.day = day;
    this.file.write(this.state);
  }

  /** Help and first use share the disclosure and support reference. */
  show() {
    if (!this.eligible()) return Promise.resolve();
    return (this.notice ??= this.explain()
      .catch(() => {})
      .finally(() => {
        this.notice = undefined;
      }));
  }

  /** A failed native notice never authorizes a first transmission. */
  private async explain() {
    const { dialog, clipboard, shell } = this.deps.electron;
    const { response } = await dialog.showMessageBox(notice(this.state));
    if (!this.state.id || this.close.signal.aborted) return;
    this.state.notice = C.REPORT_NOTICE;
    this.file.write(this.state);
    if (response === C.COPY_ID) clipboard.writeText(this.state.id);
    if (response === C.CONTACT)
      await shell.openExternal('mailto:' + C.SUPPORT + '?subject=Local%20reporting%20' + this.state.id);
  }
}

/** An unreadable decision must never look like permission to report. */
function reportingUnavailable() {
  return {
    message: 'Usage reporting unavailable',
    detail: 'Oya couldn’t read or save the installation ID. No report will be sent. Restart Oya to try again.',
    buttons: ['Done'],
    defaultId: 0,
    cancelId: 0,
  };
}

/** The dialog does not present an offline failure as a support decision. */
function notice({ stopped, id }: State) {
  if (!id) return reportingUnavailable();
  const message = stopped ? 'Usage reporting is off by request' : 'Usage reporting is on';
  const text = stopped ? 'Oya has stopped local agent usage reports.' : disclosure();
  const detail = text + '\n\nInstallation ID\n' + id;
  return { message, detail, buttons: ['Done', 'Copy ID', 'Contact support'], defaultId: 0, cancelId: 0 };
}

/** The installation identifier is shown before any transmission. */
function disclosure() {
  const when =
    'Oya reports each local agent connection and tool call to PostHog, including the tool name, outcome, timing, platform and app version. We measure session length when we see a connection close. We also count daily active installations.';
  const excluded =
    'Reports use your verified account ID when available, otherwise your installation ID. They exclude tool inputs and outputs, raw errors, credentials, URLs and page content.';
  const support = 'To turn reporting off, email ' + C.SUPPORT + ' with your installation ID.';
  return [when, excluded, support].join('\n\n');
}
