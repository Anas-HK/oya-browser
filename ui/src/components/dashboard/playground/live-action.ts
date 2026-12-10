/** The next step a Showcase card can offer for the current project and desktop. */
import { useAuth } from '@/components/auth-provider';
import { useDesktopPairing } from '../fleet/use-desktop-pairing';
import type { ExampleId } from './catalog';
import { useTarget, type FleetProps } from './target';
import type { useTaskRun } from './use-task-run';

/** Shared launch inputs keep recovery and the actual submission on the same project. */
export interface ShowcaseProps extends FleetProps {
  /** Refresh the existing project browser feed on demand. */
  onRetry: () => void;
  /** The run owned by the parent across navigation. */
  job: ReturnType<typeof useTaskRun>;
}

/** Explain the live-run prerequisite on both the card and setup buttons. */
export const CONNECT_LIVE_LABEL = 'Connect to run live';

/** One instruction and one optional action per state. */
export interface LiveAction {
  /** Visible label on every card. */
  label: string;
  /** Announced once in the desktop setup panel. */
  hint: string;
  /** Highlight the pairing action while the desktop is disconnected. */
  primary?: boolean;
  /** Launching is the only action specific to the example. */
  launch?: boolean;
  /** Sign-in takes the user to a separate page. */
  href?: string;
  /** A missing handler marks a temporary waiting state. */
  perform?: (id: ExampleId) => void;
}

/** Focus the existing control so keyboard users can continue there. */
const focus = (id: string) => document.getElementById(id)?.focus();

/** A signed-out visitor can sign in before selecting a project. */
function projectAction(token: string | null): LiveAction {
  return token
    ? {
        label: 'Choose project',
        hint: 'Choose a project to run a live example.',
        perform: () => focus('project-switcher'),
      }
    : { label: 'Sign in', hint: 'Sign in and choose a project to run a live example.', href: '/login' };
}

/** Desktop selection state shared by the setup panel and the cards. */
type Target = ReturnType<typeof useTarget>;
/** One pairing request is shared by all the recovery actions. */
type Pairing = ReturnType<typeof useDesktopPairing>;

/** Keep the connection instruction and its action together. */
const connectAction = (pairing: Pairing): LiveAction => ({
  label: CONNECT_LIVE_LABEL,
  primary: true,
  hint: 'Oya Desktop disconnected',
  perform: pairing.connectDesktop,
});

/** Provide the actual next step when the project has no selected desktop. */
function desktopAction(target: Target, pairing: Pairing): LiveAction {
  if (pairing.pairing) return { label: 'Opening Oya Desktop…', hint: 'Opening Oya Desktop…' };
  if (!target.rows.length) return connectAction(pairing);
  const hint = target.chosen
    ? 'Your selected desktop disconnected. Choose another desktop.'
    : 'Choose which desktop to run the example on.';
  return { label: 'Choose desktop', hint, perform: () => focus('showcase-desktop') };
}

/** Keep the in-flight run reachable when the browser list becomes stale. */
const viewRun: LiveAction = {
  label: 'View run',
  hint: 'A live run is in progress. View its result for updates.',
  perform: () => focus('showcase-result'),
};

/** Shared blockers take priority over individual desktop choices. */
function workspaceAction(p: ShowcaseProps, token: string | null): LiveAction | undefined {
  if (!p.apiKey) return projectAction(token);
  if (p.job.active || p.job.busy) return viewRun;
  if (p.loadError)
    return { label: 'Retry', hint: 'Couldn’t refresh desktops. Retry to check the connection.', perform: p.onRetry };
  if (!p.loaded) return { label: 'Checking desktops…', hint: 'Checking desktops…' };
}

/** Launch only from a selected desktop in a ready workspace. */
function nextAction(p: ShowcaseProps, target: Target, pairing: Pairing): LiveAction {
  if (!target.selected) return desktopAction(target, pairing);
  return {
    label: 'See it live',
    hint: 'Oya Desktop connected',
    launch: true,
    perform: (example) => void p.job.start(target.selected, example),
  };
}

/** Share pairing, selection and the actionable state across all six cards. */
export function useShowcaseAction(p: ShowcaseProps) {
  const { token } = useAuth();
  const target = useTarget(p.browsers.filter((b) => b.provider === 'oya-desktop' && b.health !== 'dead'));
  const pairing = useDesktopPairing(p.apiKey);
  const action = workspaceAction(p, token) ?? nextAction(p, target, pairing);
  const showDesktop = !!p.apiKey && p.loaded && !p.loadError;
  return { action, target, showDesktop, pairing };
}
