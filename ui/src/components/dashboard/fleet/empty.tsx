/** Show how a new project can connect its first browser. */
import { Monitor } from 'lucide-react';
import DesktopButton from './desktop-button';

/** Cloud launch is available in the header; the empty fleet also offers desktop pairing. */
export default function Empty({ apiKey }: { /** Current project authorization. */ apiKey: string }) {
  return (
    <div className="fleet-empty">
      <Monitor className="h-6 w-6 text-text-muted" aria-hidden="true" />
      <h2>No browsers running</h2>
      <p>Start a cloud browser or connect Oya Desktop to see its activity here.</p>
      <DesktopButton apiKey={apiKey} />
    </div>
  );
}
