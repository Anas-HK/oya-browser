/**
 * The Playbooks tab's title, count, and its Import and Record buttons.
 */
'use client';

import PageHeading from '../page-heading';
import { CircleDot, Upload } from 'lucide-react';
import { useRef } from 'react';

/** Props for the header. */
interface Props {
  /** How many playbooks there are. */
  count?: number;
  /** Opens the recording dialog. */
  onRecord: () => void;
  /** Imports a playbook export file. */
  onImport: (file: File) => void;
}

/** Props for the import button. */
interface ImportProps {
  /** Imports the chosen file. */
  onImport: (file: File) => void;
}

/** A button that picks a playbook export file to import. */
function ImportButton({ onImport }: ImportProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button className="btn-ghost" onClick={() => input.current?.click()} title="Import a playbook exported elsewhere">
        <Upload className="h-4 w-4" /> Import
      </button>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        className="hidden"
        aria-label="Playbook export file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onImport(file);
          e.target.value = '';
        }}
      />
    </>
  );
}

/** The title, count and Record button. */
export default function TabHeader({ count, onRecord, onImport }: Props) {
  return (
    <PageHeading
      title="Recorded workflows (Playbooks)"
      count={count}
      description="Record a browser task as a playbook. Replay it with different values whenever you need it."
    >
      <ImportButton onImport={onImport} />
      <button
        className="btn-primary"
        onClick={onRecord}
        title="Do the task yourself in a live browser and keep it as a playbook"
      >
        <CircleDot className="h-4 w-4" /> Record a flow
      </button>
    </PageHeading>
  );
}
