/** Shared contracts for HTTP requests, fixture records, sessions and delivery. */
import type { IncomingMessage, ServerResponse } from 'node:http';
/** Supported mock destinations. */
export type Portal = 'availity' | 'carelon' | 'radmd';
/** Node HTTP boundaries. */
export type Request = IncomingMessage;
/** Node response boundary. */
export type Response = ServerResponse;
/** String-valued form fields after input normalization. */
export type Fields = Record<string, string>;
/** Fixture account credentials and supported MFA factors. */
export interface Account {
  /** Username resolved by the active profile. */
  user: string;
  /** Human-readable display label. */
  name: string;
  /** Configured recipient for email verification. */
  email: string;
  /** Configured recipient in international phone format. */
  phone: string;
  /** Optional base32 authenticator seed. */
  totp?: string;
}
/** Fixture patient data used by lookup controls. */
export interface Member {
  /** Stable fixture lookup identifier. */
  id: string;
  /** Given name used in patient searches. */
  first: string;
  /** Family name used in patient searches. */
  last: string;
  /** Date of birth in the portal display format. */
  dob: string;
  /** Health-plan label selected in the form. */
  plan: string;
  /** Fixture benefit group. */
  group: string;
}
/** An ordering provider or rendering facility. */
export interface Provider {
  /** Provider identifier used by lookup controls. */
  npi: string;
  /** Human-readable display label. */
  name: string;
  /** Distinguishes ordering providers from facilities. */
  kind: string;
  /** Displayed network participation. */
  network: string;
}
/** Searchable physician fields added to an ordering provider. */
export interface Physician extends Provider {
  /** Searchable practice street address. */
  address: string;
  /** Searchable postal code. */
  zip: string;
  /** Configured recipient in international phone format. */
  phone: string;
  /** Fixture tax identifier. */
  taxId: string;
  /** Displayed ordering specialty. */
  specialty: string;
}
/** One authorization record stored in the local ledger. */
export interface Authorization {
  /** Local authorization or order reference. */
  ref: string;
  /** Portal boundary owning this record. */
  portal: Portal;
  /** Selected patient or member identifier. */
  member: string;
  /** Selected payer display name. */
  payer: string;
  /** Requested procedure code. */
  cpt: string;
  /** Supplied diagnosis code. */
  icd: string;
  /** Ordering provider NPI. */
  provider: string;
  /** Rendering facility NPI. */
  facility: string;
  /** First authorized date of service. */
  from: string;
  /** Recipient or end date, according to the enclosing record. */
  to: string;
  /** Current fixture determination. */
  status: string;
  /** Related delegated-vendor reference, when present. */
  vendorRef: string | null;
  /** Timestamped local status transitions. */
  history: string[][];
  /** Clinical text attached to the fixture. */
  notes: string;
  /** Rendered fixture determination text. */
  letter: string;
}
/** In-progress RadMD request selections. */
export interface PatientSelection {
  /** Selected patient or member identifier. */
  member: Member;
  /** Health-plan label selected in the form. */
  plan: string;
  /** Selected ordering physician. */
  physician?: Physician;
  /** Selected procedure-list option. */
  procedure?: string;
  /** Requested procedure code. */
  cpt?: string;
}
/** Carelon draft persists between clinical question pages. */
export interface Order {
  /** Selected patient or member identifier. */
  member: string;
  /** Selected payer display name. */
  payer: string;
  /** Ordering provider NPI. */
  provider: string;
  /** Rendering facility NPI. */
  facility: string;
  /** Requested procedure code. */
  cpt: string;
  /** Supplied diagnosis code. */
  icd: string;
  /** Requested date of service. */
  serviceDate: string;
  /** Portal through which the draft was started. */
  via: string;
  /** Local authorization or order reference. */
  ref?: string;
  /** Clinical questionnaire responses by field name. */
  answers?: Fields;
  /** Uploaded filename; file contents are not retained. */
  docName?: string | null;
  /** Whether the optional document step is complete. */
  docsDone?: boolean;
}
/** Mutable session details are explicit so misspelled field names fail type checking. */
export interface SessionData {
  /** Selected verification factor. */
  method?: string;
  /** Whether the first-session notice was dismissed. */
  seenNotice?: boolean;
  /** Selected provider organization. */
  org?: string;
  /** Members for which the draft warning was shown. */
  drafted?: Record<string, boolean>;
  /** RadMD selections carried across request steps. */
  radmdPatient?: PatientSelection;
  /** Carelon draft awaiting submission. */
  order?: Order | null;
}
/** A portal-scoped browser session. */
export interface Session {
  /** Portal boundary owning this record. */
  portal: Portal;
  /** Username resolved by the active profile. */
  user: string;
  /** Human-readable display label. */
  name?: string;
  /** Current authentication stage. */
  stage: string;
  /** Idle expiry time in epoch milliseconds. */
  expires: number;
  /** Typed mutable workflow state. */
  data: SessionData;
}
/** Captured verification message with delivery status but no provider credentials. */
export interface Message {
  /** Recipient or end date, according to the enclosing record. */
  to: string;
  /** Email or SMS transport choice. */
  channel: string;
  /** Verification email subject. */
  subject: string;
  /** Verification message content. */
  body: string;
  /** Creation time in epoch milliseconds. */
  at: number;
  /** Observed capture or provider acceptance state. */
  delivery?: string;
  /** Provider-assigned delivery identifier, when returned. */
  providerId?: string;
}
/** Route commands share a common request/response shape. */
export type Handler = (req: Request, res: Response) => unknown;
/** Clinical question name, label and offered answers. */
export type Question = [string, string, string[]];
