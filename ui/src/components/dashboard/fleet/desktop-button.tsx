/** Pair Oya Desktop with the current project from the fleet. */
import { MonitorSmartphone } from 'lucide-react';
import { useDesktopPairing } from './use-desktop-pairing';

/** Each fleet state renders one pairing action. */
export default function DesktopButton({ apiKey }: { /** Current project authorization. */ apiKey: string }) {
  const { pairing, connectDesktop } = useDesktopPairing(apiKey);
  return (
    <button className="btn-ghost" onClick={connectDesktop} disabled={pairing}>
      <MonitorSmartphone aria-hidden="true" className="h-4 w-4" /> Connect desktop browser
    </button>
  );
}
