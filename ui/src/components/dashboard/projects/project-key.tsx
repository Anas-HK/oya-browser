/** A project-scoped key field for Home, Settings and onboarding. */
'use client';

import { Check, KeyRound, Loader2 } from 'lucide-react';
import { useAuth } from '@/components/auth-provider';
import { FIELD_CLASS } from './constants';
import { useProjectKey } from './use-project-key';

/** Access to the selected project lasts only for this account. */
interface Scope {
  /** The signed-in account token authorizes an explicit reveal. */
  token: string;
  /** The requested project. */
  projectId: string;
}

/** The field and clipboard feedback share the lifetime of one project and signed-in account. */
function KeyField({ token, projectId }: Scope) {
  const k = useProjectKey(token, projectId);
  const Icon = k.busy ? Loader2 : k.copied ? Check : KeyRound;
  const label = k.busy
    ? 'Getting key…'
    : k.copied
      ? 'Copied to clipboard'
      : k.key
        ? 'Copy again'
        : k.error
          ? 'Retry'
          : 'Show and copy API key';
  return (
    <div className="space-y-2">
      {k.key && (
        <input
          readOnly
          aria-label="API key"
          value={k.key}
          onFocus={(e) => e.target.select()}
          className={`${FIELD_CLASS} font-mono`}
        />
      )}
      <button type="button" className="btn-ghost border border-border-control" onClick={k.show} disabled={k.busy}>
        <Icon aria-hidden="true" className={`h-4 w-4 ${k.busy ? 'animate-spin' : ''}`} />
        <span aria-live="polite">{label}</span>
      </button>
      {k.key && !k.copied && (
        <p role="status" className="text-sm text-text-muted">
          Select the key and copy it manually.
        </p>
      )}
      {k.error && (
        <p role="alert" className="text-sm text-red">
          {k.error}
        </p>
      )}
    </div>
  );
}

/** Console credentials permit browser operations; only an account may request the project key. */
export default function ProjectKey({ projectId }: { /** The open project. */ projectId: string | null }) {
  const { token, user } = useAuth();
  if (!token || !projectId)
    return (
      <div className="space-y-2">
        <button className="btn-ghost border border-border-control" disabled>
          <KeyRound className="h-4 w-4" />
          Show and copy API key
        </button>
        <p className="text-sm text-text-muted">
          {token ? 'Select a project to access its key.' : 'Sign in with the project owner account to access its key.'}
        </p>
      </div>
    );
  return <KeyField key={JSON.stringify([user?.id, projectId])} token={token} projectId={projectId} />;
}
