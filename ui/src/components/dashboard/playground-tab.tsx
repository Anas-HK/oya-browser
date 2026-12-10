/** Project navigation keeps the Showcase run alive while the SDK example owns its tab and result. */
import { useCloudSession } from './playground/use-cloud-session';
import { useExamples } from './playground/examples';
import dynamic from 'next/dynamic';
import ShowcaseTab from './showcase-tab';
import { useTaskRun } from './playground/use-task-run';
import type { FleetProps } from './playground/target';

/** Load the editor and its SDK runner only when the workspace opens. */
const SdkWorkspace = dynamic(() => import('./playground/sdk-workspace'));

/** Retain an accepted live run across ordinary sidebar navigation. */
export default function PlaygroundTab(
  p: FleetProps & {
    /** Stable project id for recovering a cloud browser after reloading. */ projectId?: string | null;
    /** Refresh the current desktop list. */ onRetry: () => void;
    /** Current destination. */ tab: string;
    /** Open the browser launcher. */ onStart: () => void;
  },
) {
  const examples = useExamples();
  const cloud = useCloudSession(p.projectId, p.apiKey, p.tab === 'playground');
  const job = useTaskRun(p.apiKey);
  if (p.tab === 'demos') return <ShowcaseTab {...p} job={job} />;
  return p.tab === 'playground' ? <SdkWorkspace cloud={cloud} apiKey={p.apiKey} examples={examples} /> : null;
}
