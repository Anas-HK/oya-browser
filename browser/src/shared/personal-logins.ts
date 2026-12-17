/** Trusted shell contracts. The stored password is deliberately absent from every shell reply. */
export interface LoginLabel {
  /** Opaque id distinguishes multiple accounts on a site. */
  id: string;
  /** Canonical HTTPS origin, including non-default ports. */
  origin: string;
  /** User-entered account label. */
  username: string;
}

/** An existing login can retain its secret only when its origin stays unchanged. */
export interface LoginEdit extends Omit<LoginLabel, 'id'> {
  /** Missing for a newly created account. */
  id?: string;
  /** Sent once from a masked shell form. Blank means unchanged for an edit. */
  password: string;
}

/** Operations use an expiring, window-local selection so stale forms cannot silently change profiles. */
export type LoginCommand =
  | { /** Management or the current site's picker. */ op: 'manage' | 'pick' }
  | { /** Discard the displayed list. */ op: 'dismiss'; /** Selection identity. */ ticket: string }
  | {
      /** Only a deliberate choice can fill a page or delete an account. */ op: 'fill' | 'remove';
      /** Scope. */ ticket: string;
      /** Stored row. */ id: string;
    }
  | {
      /** User-confirmed replacement or creation. */ op: 'save';
      /** Scope. */ ticket: string;
      /** One-use input. */ entry: LoginEdit;
    };

/** Only fixed error codes leave main. Native exceptions can contain paths or private input. */
export type LoginFailure =
  'unavailable' | 'locked' | 'invalid' | 'duplicate' | 'stale' | 'target' | 'reload' | 'storage' | 'limit';

/** A list expires when the account, document or security context changes. */
export interface LoginList {
  /** Opaque right to operate on this view. */
  ticket: string;
  /** Present only for an exact-origin picker. */
  origin?: string;
  /** No password fields or encrypted data. */
  rows: LoginLabel[];
}

/** Management calls return a refreshed list. Successful fill and dismissal have no payload. */
export type LoginReply =
  LoginList | { /** Stable failure reason. */ error: LoginFailure } | { /** Operation finished. */ done: true };

/** The isolated preload receives a one-use offer. Nothing is installed on the website's window. */
export const LOGIN_FILL = {
  request: 'personal-login:prepare',
  claim: 'personal-login:claim',
  finished: 'personal-login:finished',
} as const;
