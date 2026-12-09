/** The Demos tab's state: what can run where, the chosen demo and browser, and the run it started. */
import { useEffect, useState } from 'react';
import { useAuth } from '@/components/auth-provider';
import { adminDemos, adminDemoRun, adminStartDemo } from '@/lib/api';
import { useAdminFeed } from './use-admin-feed';
import { DEMO_POLL_MS, DEMO_TICK_MS } from './constants';
import { Status } from '@/lib/http-status';

/** One demo the server offers. */
export interface DemoOption {
  /** Its id, sent back to start it. */ id: string;
  /** The card's title. */ label: string;
  /** The card's one-line summary. */ summary: string;
  /** Whether it runs on a mock portal rather than a live site. */ mock?: boolean;
}

/** One of the admin's connected desktop browsers. */
export interface DesktopOption {
  /** The browser's id. */ id: string;
  /** Its name, shown in the picker. */ name: string;
}

/** What the server lists for the tab. */
export interface DemoCatalog {
  /** The demos. */ demos: DemoOption[];
  /** The admin's desktop browsers. */ browsers: DesktopOption[];
}

/** Where the run is: not started, running, finished, failed or waiting for a person. */
export type DemoPhase = 'idle' | 'starting' | 'running' | 'done' | 'failed' | 'attention';

/** The run the tab started, as the page shows it. */
export interface DemoRun {
  /** Where it is. */ phase: DemoPhase;
  /** The reference, reason or request to show. */ message: string;
  /** The run's id once started. */ id?: string;
  /** When it started, for the elapsed time. */ startedAt?: number;
}

/** A run as the server reports it: only what the tab reads. */
interface ServerRun {
  /** Its status. */ status: string;
  /** The agent's answer when it finished. */ result?: { /** The answer's text. */ text?: string } | null;
  /** Why it failed. */ error?: string | null;
  /** What it is waiting for a person to do. */
  attention?: { /** Said to the person. */ message?: string; /** The kind of wait. */ reason?: string } | null;
}

/** The reference number a confirmation names, or its first line when it names none. */
export function referenceOf(text = '') {
  const found = /reference(?:\s*(?:number|no\.?|#))?\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{3,})/i.exec(text);
  return found
    ? found[1]
    : text
        .split('\n')[0]
        .replace(/^\W*DONE\W*/i, '')
        .trim();
}

/** The tab's view of a server run. */
export function phaseOf(run: ServerRun): Pick<DemoRun, 'phase' | 'message'> {
  if (run.status === 'succeeded') return { phase: 'done', message: referenceOf(run.result?.text) };
  if (run.status === 'failed') return { phase: 'failed', message: run.error || run.result?.text || 'The run failed.' };
  if (run.status === 'needs_attention')
    return { phase: 'attention', message: run.attention?.message || run.attention?.reason || 'It needs a person.' };
  return { phase: 'running', message: '' };
}

/** Whether the run is still going and worth asking about. */
const live = (run: DemoRun) => Boolean(run.id) && (run.phase === 'running' || run.phase === 'attention');

/** Asks about the run every few seconds while it is live, folding each answer in. */
function usePolling(token: string | null, run: DemoRun, keep: (next: (old: DemoRun) => DemoRun) => void) {
  const going = live(run);
  useEffect(() => {
    if (!token || !going || !run.id) return;
    const ask = () => adminDemoRun(token, run.id as string).then(fold(keep), failed(keep));
    const timer = setInterval(ask, DEMO_POLL_MS);
    return () => clearInterval(timer);
  }, [token, going, run.id, keep]);
}

/** Folds a server answer into the run. */
const fold = (keep: (next: (old: DemoRun) => DemoRun) => void) => (server: ServerRun) =>
  keep((old) => ({ ...old, ...phaseOf(server) }));

/** Ends the run on a signed-out answer; any other failed poll is retried on the next tick. */
const failed = (keep: (next: (old: DemoRun) => DemoRun) => void) => (error: unknown) => {
  if (![Status.UNAUTHORIZED, Status.FORBIDDEN].includes(Object(error).status)) return;
  keep((old) => ({ ...old, phase: 'failed', message: 'You were signed out. Sign in to see this run’s result.' }));
};

/** An error's message. */
const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong.');

/** Seconds since the run started, ticking while it is live. */
function useElapsed(run: DemoRun) {
  const [now, setNow] = useState(() => Date.now());
  const going = live(run) || run.phase === 'starting';
  useEffect(() => {
    if (!going) return;
    const timer = setInterval(() => setNow(Date.now()), DEMO_TICK_MS);
    return () => clearInterval(timer);
  }, [going]);
  return run.startedAt ? Math.max(0, now - run.startedAt) : 0;
}

/** Starts the chosen demo, moving the run through starting to running or failed. */
async function begin(token: string, demo: string, browser: string, keep: (run: DemoRun) => void) {
  const startedAt = Date.now();
  keep({ phase: 'starting', message: '', startedAt });
  try {
    const run = (await adminStartDemo(token, demo, browser)) as { /** The run's id. */ id: string };
    keep({ phase: 'running', message: '', id: run.id, startedAt });
  } catch (error) {
    keep({ phase: 'failed', message: errorText(error), startedAt });
  }
}

/** The chosen demo and browser, defaulting to the first of each once the catalog loads. */
function useChoice(catalog: DemoCatalog | null) {
  const [demo, setDemo] = useState('');
  const [browser, setBrowser] = useState('');
  const demoId = demo || catalog?.demos[0]?.id || '';
  const known = catalog?.browsers.some((b) => b.id === browser);
  const browserId = known ? browser : catalog?.browsers[0]?.id || '';
  return { demoId, browserId, setDemo, setBrowser };
}

/** The run the tab started, its elapsed time, and whether it is still going. */
function useRun(token: string | null) {
  const [run, setRun] = useState<DemoRun>({ phase: 'idle', message: '' });
  usePolling(token, run, setRun);
  const elapsed = useElapsed(run);
  return { run, setRun, elapsed, busy: run.phase === 'starting' || live(run) };
}

/** Everything the Demos tab shows and does. */
export function useDemos() {
  const { token } = useAuth();
  const feed = useAdminFeed<DemoCatalog>(token, adminDemos);
  const choice = useChoice(feed.value);
  const { setRun, ...run } = useRun(token);
  const start = () => token && choice.browserId && void begin(token, choice.demoId, choice.browserId, setRun);
  return { feed, ...choice, ...run, start };
}

/** The Demos tab's state. */
export type DemosState = ReturnType<typeof useDemos>;
