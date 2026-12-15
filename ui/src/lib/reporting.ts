/** Account operations use a session-aware transport, never a project key. */
export interface RegisteredServer {
  /** New registration independent of anonymous reports. */ id: string;
  /** Operator-supplied display label. */ name: string;
  /** Last authenticated check-in, absent while awaiting configuration. */ last_seen: string | null;
  /** Latest connected count from the reporting process. */ browsers: number | null;
  /** Release from the latest check-in. */ version: string | null;
  /** Revocation is permanent. */ revoked_at: string | null;
  /** Visible only to staff. */ operator?: string;
}

/** Account calls preserve the console's session and impersonation guards. */
type SessionRequest = <T>(path: string, body?: object) => Promise<T>;

/** Only this first response exposes the credential. */
type Issued = { /** Store immediately. */ credential: string };

/** Reporting identities are deliberately separate from project and licensing credentials. */
export function reportingApi(request: SessionRequest) {
  return {
    servers: () => request<RegisteredServer[]>('/reporting/servers'),
    register: (name: string, id: string) => request<Issued>('/reporting/servers', { name, id }),
    revoke: (id: string) => request<void>('/reporting/revoke', { id }),
    attach: (code: string) => request<void>('/reporting/pairing', { code }),
    registrations: () => request<RegisteredServer[]>('/admin/registrations'),
    suppress: (id: string, reason: string) => request<void>('/admin/reporting/suppress', { id, reason }),
  };
}
