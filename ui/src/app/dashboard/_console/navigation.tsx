/** Project destinations and utilities shared by the desktop rail and the phone menu. */
import { useState } from 'react';
import { BookOpen, Keyboard, Menu } from 'lucide-react';
import Link from 'next/link';
import Dialog from '@/components/ui/dialog';
import type { Console } from './use-console';
import { TABS, type MainTab } from './view';
import styles from './workspace.module.css';

/** The console owns destinations and dialogs in both presentations. */
interface Props {
  /** Current project capabilities and navigation actions. */
  c: Console;
}

/** Shows the destinations available to this project and identifies the current one. */
function Destinations({ c, select }: Props & { /** Activates the chosen page. */ select: (tab: MainTab) => void }) {
  return (
    <nav aria-label="Project navigation" className={styles.destinations}>
      {TABS.filter((item) => item.key !== 'assistants' || c.assistantsEnabled).map(({ key, label, icon: Icon }) => (
        <button
          key={key}
          aria-current={c.view.tab === key ? 'page' : undefined}
          data-dialog-initial={c.view.tab === key || undefined}
          onClick={() => select(key)}
        >
          <Icon aria-hidden="true" />
          {label}
        </button>
      ))}
    </nav>
  );
}

/** Announces the destination after the mobile dialog has restored focus to its opener. */
function focusDestination() {
  const region = document.getElementById('console-destination');
  const headings = region?.querySelectorAll<HTMLElement>('h1,h2');
  const target = Array.from(headings ?? []).find((heading) => !heading.closest('[hidden]')) ?? region;
  if (target) {
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }
}

/** Keeps reference material and project settings within reach from any destination. */
function NavigationLinks({ c, close }: Props & { /** Dismisses the mobile menu. */ close: () => void }) {
  const select = (tab: MainTab) => {
    close();
    c.patch({ tab });
    requestAnimationFrame(focusDestination);
  };
  return (
    <>
      <Destinations c={c} select={select} />
      <nav aria-label="Help" className={styles.utilities}>
        <Link href="/docs">
          <BookOpen aria-hidden="true" />
          Documentation
        </Link>

        <button
          onClick={() => {
            close();
            c.patch({ showHelp: true });
          }}
        >
          <Keyboard aria-hidden="true" />
          Keyboard shortcuts
        </button>
      </nav>
    </>
  );
}

/** Keeps the rail persistent on desktop and gives the phone menu focus trapping and Escape. */
export default function Navigation({ c }: Props) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <div className={styles.rail}>
        <NavigationLinks c={c} close={close} />
      </div>
      <button className={styles.menu} onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open}>
        <Menu aria-hidden="true" /> Menu
      </button>
      <Dialog open={open} onClose={close} title="Project menu">
        {open && <NavigationLinks c={c} close={close} />}
      </Dialog>
    </>
  );
}
