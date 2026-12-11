/** Persistent workspace identity, project session, and account controls. */
'use client';

import { useState } from 'react';
import { Settings } from 'lucide-react';
import { OyaWordmark } from '@/components/oya-logo';
import ThemeToggle from '@/components/theme-toggle';
import ProjectSwitcher from './project-switcher';
import ProfileDialog from './profile-dialog';
import HealthBadge from './header/health-badge';
import DownloadMenu from './header/download-menu';
import UserMenu from './header/user-menu';

/** Context for the header and the continuously mounted project switcher. */
interface HeaderProps {
  /** The console credential for the open project. */
  apiKey: string;
  /** Replaces the console credential when the project changes. */
  setApiKey: (credential: string, project: string | null) => void;
  /** Current destination for the workspace breadcrumb. */
  destination: string;
  /** Keeps settings accessible while onboarding replaces navigation. */
  onOpenSettings?: () => void;
}

/** The header and selector occupy adjacent grid areas around the workspace. */
export default function Header({ apiKey, setApiKey, destination, onOpenSettings }: HeaderProps) {
  const [showProfile, setShowProfile] = useState(false);
  return (
    <>
      <nav aria-label="Console home" className="console-brand">
        <OyaWordmark href="/dashboard" label="Oya" />
      </nav>
      <header className="console-toolbar">
        <div className="console-path">
          <span>Workspace</span>
          <span aria-hidden="true">/</span>
          {destination}
        </div>
        <HealthBadge />
        <DownloadMenu />
        <ThemeToggle />
        {onOpenSettings && (
          <button className="btn-icon" aria-label="Settings" onClick={onOpenSettings}>
            <Settings />
          </button>
        )}
        <UserMenu onOpenProfile={() => setShowProfile(true)} />
      </header>
      <div className="console-project">
        <ProjectSwitcher apiKey={apiKey} setApiKey={setApiKey} />
      </div>
      <ProfileDialog open={showProfile} onClose={() => setShowProfile(false)} />
    </>
  );
}
