/** Project Home pairs a desktop installation prompt with explicit access to the project's API key. */
import PageHeading from '@/components/dashboard/page-heading';
import { ProjectTrust } from '@/components/dashboard/project-trust';
import { useState } from 'react';
import { Check, Copy, KeyRound, Terminal } from 'lucide-react';
import { ProjectKey } from '@/components/dashboard/project-switcher';
import styles from './workspace.module.css';

/** The desktop install instructions published in the repository's getting-started guide. */
const SETUP_PROMPT =
  "Install Oya Browser on this computer and connect it to this agent. Use the desktop installer command for my OS from https://oyabrowser.com/llms.txt. Run it with claude-code if you're Claude Code or codex if you're Codex. Tell me when to click Connect in Oya.";

/** Keeps selectable instructions on screen when clipboard access is refused. */
function SetupPrompt() {
  const [result, setResult] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(SETUP_PROMPT);
      setResult('Prompt copied');
    } catch {
      setResult('Select the prompt and copy it manually.');
    }
  };
  return (
    <section className={styles.card}>
      <Terminal className={styles.symbol} aria-hidden="true" />
      <h2>Connect your desktop browser</h2>
      <p>Paste this into Claude Code or Codex on your Mac or Windows PC.</p>
      <div className={styles.prompt}>{SETUP_PROMPT}</div>
      <div className={styles.copyRow}>
        <button className="btn-primary" onClick={copy}>
          {result === 'Prompt copied' ? <Check /> : <Copy />} Copy setup prompt
        </button>
        <span role="status">{result}</span>
      </div>
    </section>
  );
}

/** Scrolls independently of the rail and never uses the console credential as a displayed key. */
export default function ProjectHome({
  projectId,
}: {
  /** Project authorized for key retrieval. */ projectId: string | null;
}) {
  return (
    <div className="project-frame">
      <PageHeading title="Project home" />
      <ProjectTrust />
      <div className={styles.setupGrid}>
        <SetupPrompt />
        <section className={styles.card}>
          <KeyRound className={styles.symbol} aria-hidden="true" />
          <h2>Project API key</h2>
          <p>Use this key to connect your SDK, CLI, or MCP client to this project.</p>
          <ProjectKey projectId={projectId} />
        </section>
      </div>
    </div>
  );
}
