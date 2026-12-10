/**
 * The Routines tab's title, count, what routines are for, and New routine.
 */
'use client';

import PageHeading from '../page-heading';
import { Plus } from 'lucide-react';
import { ROUTINES_TEXT } from './constants';

/** Props for the header. */
interface Props {
  /** How many routines there are. */
  count?: number;
  /** Opens the editor on a new routine. */
  onCreate: () => void;
}

/** The title, count and New routine. */
export default function TabHeader({ count, onCreate }: Props) {
  return (
    <PageHeading title="Scheduled tasks" count={count} description={ROUTINES_TEXT.hint}>
      <button className="btn-primary" onClick={onCreate}>
        <Plus className="h-4 w-4" /> {ROUTINES_TEXT.create}
      </button>
    </PageHeading>
  );
}
