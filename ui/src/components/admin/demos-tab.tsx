/** The admin page's Demos tab: run a mock-portal demo in a new tab of your own Oya desktop browser. */
'use client';
import { Check, Download, Loader2 } from 'lucide-react';
import { SnapshotHeading } from './feed-state';
import { useDemos, type DemosState, type DemoRun } from './use-demos';
import { CLOCK_DIGITS, MS_PER_SECOND, SECONDS_PER_MINUTE } from './constants';

/** Elapsed time as m:ss. */
const clock = (ms: number) => {
  const seconds = Math.floor(ms / MS_PER_SECOND);
  return `${Math.floor(seconds / SECONDS_PER_MINUTE)}:${String(seconds % SECONDS_PER_MINUTE).padStart(CLOCK_DIGITS, '0')}`;
};

/** The note shown when no desktop browser is connected, with the download link. */
function NoBrowser() {
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-yellow">
      No Oya desktop browser is connected to your account. Open Oya Browser, sign in, then Refresh.
      <a
        href="/downloads"
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 font-medium underline"
      >
        <Download className="h-3.5 w-3.5" /> Download Oya Browser
      </a>
    </p>
  );
}

/** The browser picker: the admin's connected desktop browsers. */
function BrowserPicker({ d }: { /** Tab state. */ d: DemosState }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-text-muted">
      Browser
      <select
        value={d.browserId}
        onChange={(e) => d.setBrowser(e.target.value)}
        disabled={d.busy}
        className="min-h-11 truncate rounded-md border border-border bg-bg px-3 text-[13px] text-text"
      >
        {d.feed.value?.browsers.map((b) => (
          <option key={b.id} value={b.id} title={b.name}>
            {b.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The portal cards, a radio group. */
function DemoCards({ d }: { /** Tab state. */ d: DemosState }) {
  return (
    <fieldset className="grid gap-3 sm:grid-cols-2" disabled={d.busy}>
      <legend className="mb-1 text-xs text-text-muted">Portal</legend>
      {d.feed.value?.demos.map((demo) => (
        <label
          key={demo.id}
          className="flex cursor-pointer gap-3 rounded-md border border-border p-3 has-[:checked]:border-accent has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent"
        >
          <input
            type="radio"
            name="demo"
            value={demo.id}
            checked={d.demoId === demo.id}
            onChange={() => d.setDemo(demo.id)}
          />
          <span className="flex flex-col gap-1">
            <span className="text-[13px] font-medium text-text">{demo.label}</span>
            <span className="text-[13px] text-text-muted">{demo.summary}</span>
            <span className="w-fit rounded border border-border px-1.5 text-xs text-text-dim">
              {demo.mock ? 'MOCKED' : 'LIVE SITE'}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** What the run line says for each phase. */
const LINES: Record<DemoRun['phase'], (run: DemoRun, browser: string, elapsed: string) => string> = {
  idle: () => '',
  starting: () => 'Starting…',
  running: (_run, browser, elapsed) => `Running in ${browser} · ${elapsed}`,
  done: (run) => `Done. Reference ${run.message}`,
  failed: (run) => `Failed: ${run.message}`,
  attention: (run) => `Needs a person: ${run.message}. Finish it in the Oya tab.`,
};

/** The colour of the run line, by phase. */
const TONE: Partial<Record<DemoRun['phase'], string>> = {
  failed: 'text-red',
  attention: 'text-yellow',
  done: 'text-accent',
};

/** The run's status line under the button. */
function RunLine({ d }: { /** Tab state. */ d: DemosState }) {
  const browser = d.feed.value?.browsers.find((b) => b.id === d.browserId)?.name || 'your browser';
  const text = LINES[d.run.phase](d.run, browser, clock(d.elapsed));
  const failed = d.run.phase === 'failed';
  return (
    <p
      role={failed ? 'alert' : 'status'}
      className={`flex max-w-[65ch] items-start gap-2 break-words text-[13px] ${TONE[d.run.phase] ?? 'text-text-muted'}`}
    >
      {(d.run.phase === 'running' || d.run.phase === 'starting') && (
        <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
      )}
      {d.run.phase === 'done' && <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />}
      {text}
    </p>
  );
}

/** The form: browser, portal, the Run demo button and the run line. */
function DemoForm({ d }: { /** Tab state. */ d: DemosState }) {
  const again = d.run.phase === 'done' || d.run.phase === 'failed';
  return (
    <div className="flex flex-col gap-4">
      <BrowserPicker d={d} />
      <DemoCards d={d} />
      <button
        type="button"
        onClick={d.start}
        disabled={d.busy || !d.browserId}
        className="min-h-11 w-fit rounded-md bg-accent px-4 text-xs font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
      >
        {d.busy ? 'Running…' : again ? 'Run again' : 'Run demo'}
      </button>
      <RunLine d={d} />
    </div>
  );
}

/** The tab body: heading, then the no-browser note or the form. */
export function DemosTab() {
  const d = useDemos();
  const catalog = d.feed.value;
  return (
    <div className="flex max-w-[40rem] flex-col gap-6">
      <SnapshotHeading
        title="Demos"
        scope="Mock portals · runs in your Oya desktop app"
        feed={d.feed}
        updated={undefined}
      />
      {d.feed.error && (
        <p role="alert" className="text-[13px] text-red">
          {d.feed.error}
        </p>
      )}
      {!catalog && !d.feed.error && <p className="text-[13px] text-text-muted">Loading browsers…</p>}
      {catalog && !catalog.browsers.length && <NoBrowser />}
      {catalog && catalog.browsers.length > 0 && <DemoForm d={d} />}
    </div>
  );
}
