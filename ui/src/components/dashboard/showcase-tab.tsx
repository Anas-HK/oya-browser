/** Browse recorded training workflows and launch examples on the project's desktop. */
import { useState } from 'react';
import Image from 'next/image';
import { Download, Monitor, MonitorPlay, Play } from 'lucide-react';
import Dialog from '@/components/ui/dialog';
import PageHeading from './page-heading';
import { useShowcaseAction, type LiveAction, type ShowcaseProps } from './playground/live-action';
import { EXAMPLES, groups, recordings, type ExampleId } from './playground/catalog';
import { Target } from './playground/target';
import RunResult from './playground/run-result';

/** Only open players fetch full recordings. */
function Recording({
  id,
  close,
}: {
  /** Selected example. */ id: ExampleId;
  /** Return to its card. */ close: () => void;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <Dialog open onClose={close} title={EXAMPLES[id].name} size="lg">
      <video
        className="w-full"
        aria-label={EXAMPLES[id].name + ' recording'}
        controls
        autoPlay
        playsInline
        src={recordings[id]?.video}
        onError={() => setFailed(true)}
      />
      {failed && <p role="alert">The recording could not be loaded. Close the player and try again.</p>}
    </Dialog>
  );
}

/** One actionable status is shared by both kinds of example. */
function LiveButton({
  id,
  action,
}: {
  /** Example to launch. */ id: ExampleId;
  /** The current launch or recovery action. */ action: LiveAction;
}) {
  if (action.href)
    return (
      <a className="showcase-live" href={action.href}>
        {action.label}
      </a>
    );
  return (
    <button
      type="button"
      className={action.primary ? 'showcase-live showcase-pair' : 'showcase-live'}
      aria-disabled={!action.perform || undefined}
      aria-label={action.launch ? 'See ' + EXAMPLES[id].name + ' live' : undefined}
      onClick={() => action.perform?.(id)}
    >
      <MonitorPlay aria-hidden="true" />
      {action.label}
    </button>
  );
}

/** A preview and its Watch recording label share one hit area and one keyboard stop. */
function RecordingPreview({ id }: { /** Example with verified footage. */ id: ExampleId }) {
  const media = recordings[id];
  return (
    <div className="showcase-preview">
      <Image unoptimized src={media.poster} alt="" width={800} height={500} />
      <span aria-hidden="true" className="showcase-time">
        {media.duration}
      </span>
      <span className="sr-only" id={`showcase-duration-${id}`}>{`Recording length ${media.duration}`}</span>
    </div>
  );
}

/** Keep the named task, its actions and the run it started together. */
function ExampleCard({
  id,
  action,
  watch,
  job,
}: {
  /** Catalog key. */ id: ExampleId;
  /** Live state for this project. */ action: LiveAction;
  /** Opens a recording without starting a run. */ watch: (id: ExampleId) => void;
  /** A run belongs to the example that initiated it. */ job: ShowcaseProps['job'];
}) {
  const { name, description } = EXAMPLES[id];
  const media = recordings[id];
  return (
    <li className="showcase-portal">
      <RecordingPreview id={id} />
      <div className="showcase-copy">
        <h3>{name}</h3>
        <p>{description}</p>
      </div>
      <div className="showcase-actions">
        {media && (
          <button
            type="button"
            className="showcase-watch"
            aria-label={'Watch recording of ' + name}
            aria-describedby={`showcase-duration-${id}`}
            onClick={() => watch(id)}
          >
            <Play aria-hidden="true" />
            Watch recording
          </button>
        )}
        <LiveButton id={id} action={action} />
      </div>
      {job.exampleId === id && <RunResult job={job} />}
    </li>
  );
}

/** Show connection status or the device picker beside the page title. */
function DesktopStatus({ action, target, showDesktop }: ReturnType<typeof useShowcaseAction>) {
  const picker = showDesktop && !!target.rows.length;
  return (
    <div className="showcase-desktop">
      <div>
        <Monitor aria-hidden="true" />
        <span aria-live="polite" className={picker && action.launch ? 'sr-only' : undefined}>
          {action.hint}
        </span>
        {picker && <Target target={target} label="Oya Desktop" id="showcase-desktop" />}
      </div>
      {showDesktop && !target.rows.length && (
        <a href="/downloads" target="_blank" rel="noreferrer">
          <Download aria-hidden="true" />
          Download Oya Desktop
        </a>
      )}
    </div>
  );
}

/** Training portals lead the page with their real footage and live examples follow. */
export default function ShowcaseTab(props: ShowcaseProps) {
  const [watch, setWatch] = useState<ExampleId | null>(null);
  const live = useShowcaseAction(props);
  return (
    <div className="project-frame showcase-page">
      <PageHeading title="Showcase" description="Watch a workflow or run it live on Oya Desktop.">
        <DesktopStatus {...live} />
      </PageHeading>
      {Object.entries(groups).map(([group, ids]) => (
        <section className="showcase-group" key={group}>
          <h2>{group}</h2>
          <ul>
            {ids.map((id) => (
              <ExampleCard key={id} id={id} action={live.action} watch={setWatch} job={props.job} />
            ))}
          </ul>
        </section>
      ))}
      {watch && <Recording id={watch} close={() => setWatch(null)} />}
    </div>
  );
}
