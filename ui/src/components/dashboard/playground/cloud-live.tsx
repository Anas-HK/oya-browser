/** Show only real frames from this project's dedicated cloud session. */
import { useEffect, useState } from 'react';
import { AppWindow } from 'lucide-react';
import { subscribeFrames } from '@/lib/live-stream';
import type { useCloudSession } from './use-cloud-session';

/** Ownership and lifecycle are retained by the parent even when the live pane is closed. */
export type Cloud = ReturnType<typeof useCloudSession>;

/** Each mounted stream buys its own short-lived ticket and releases it on navigation. */
function Frames({ id, apiKey }: { /** Browser identity. */ id: string; /** Project credential. */ apiKey: string }) {
  const [frame, show] = useState('');
  const [lost, reconnect] = useState(false);
  useEffect(
    () =>
      subscribeFrames(
        id,
        apiKey,
        (value) => {
          if (/^data:image\/(jpeg|png|webp);base64,/.test(value)) {
            show(value);
            reconnect(false);
          }
        },
        () => {
          show('');
          reconnect(true);
        },
      ),
    [id, apiKey],
  );
  return frame ? (
    // The frame already arrived via authenticated SSE and is a data URL.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={frame} alt="Live cloud browser" />
  ) : (
    <p role="status">{lost ? 'Reconnecting to live view…' : 'Waiting for the first frame…'}</p>
  );
}

/** Stop the live feed when its pane is hidden while retaining the owned session. */
export function CloudLive({
  cloud,
  apiKey,
  visible,
  stream,
}: {
  /** Project session. */ cloud: Cloud;
  /** Current credential. */ apiKey: string;
  /** The pane is on screen. */ visible: boolean;
  /** Layout has confirmed the stream will be displayed. */ stream: boolean;
}) {
  const { state } = cloud;
  return (
    <section id="sdk-live" className="sdk-live" aria-label="Live view" hidden={!visible}>
      <div className="sdk-screen">
        {state.id && state.phase === 'running' && apiKey ? (
          stream && <Frames key={state.id + apiKey} id={state.id} apiKey={apiKey} />
        ) : (
          <div className="sdk-launch">
            <AppWindow aria-hidden="true" />
            <p>
              {apiKey
                ? 'Play runs your code in a fresh cloud browser and closes it afterward.'
                : 'Choose a project to play this example.'}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
