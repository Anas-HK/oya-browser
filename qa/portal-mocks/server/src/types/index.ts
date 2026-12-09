/** Types shared across the server: requests, fixture records, sessions and messages. */
import type { IncomingMessage, ServerResponse } from 'node:http';
/** The three mock portals. */
export type Portal = 'availity' | 'carelon' | 'radmd';
/** An incoming HTTP request. */
export type Request = IncomingMessage;
/** The HTTP response being written. */
export type Response = ServerResponse;
/** A form post or JSON body, flattened to strings. */
export type Fields = Record<string, string>;
/** A test login on one portal, and where its verification codes go. */
export interface Account {
  /** Username typed at sign-in, lowercase. */
  user: string;
  /** The person's display name. */
  name: string;
  /** Where emailed codes go. */
  email: string;
  /** Where texted codes go, in international format. */
  phone: string;
  /** Base32 authenticator seed, when the account supports an authenticator app. */
  totp?: string;
}
/** A patient enrolled in a health plan. */
export interface Member {
  /** Member ID on the insurance card. */
  id: string;
  /** First name. */
  first: string;
  /** Last name. */
  last: string;
  /** Date of birth, MM/DD/YYYY. */
  dob: string;
  /** Health plan name. */
  plan: string;
  /** Benefit group within the plan. */
  group: string;
}
/** An ordering provider or rendering facility. */
export interface Provider {
  /** National Provider Identifier. */
  npi: string;
  /** Practice or facility name. */
  name: string;
  /** `provider` for an ordering physician, `facility` for where the service happens. */
  kind: string;
  /** Network status shown next to the name, such as "In Network". */
  network: string;
}
/** An ordering provider with the extra fields RadMD's physician search uses. */
export interface Physician extends Provider {
  /** Practice street address. */
  address: string;
  /** Practice ZIP code. */
  zip: string;
  /** Practice phone number. */
  phone: string;
  /** Tax ID of the practice. */
  taxId: string;
  /** Medical specialty. */
  specialty: string;
}
/** An authorization on file: seeded at start, or submitted through a portal. */
export interface Authorization {
  /** Reference or order number the portal shows. */
  ref: string;
  /** The portal it was filed on. */
  portal: Portal;
  /** Patient's member ID. */
  member: string;
  /** Health plan name. */
  payer: string;
  /** Procedure (CPT) code. */
  cpt: string;
  /** Diagnosis (ICD-10) code. */
  icd: string;
  /** Ordering provider NPI. */
  provider: string;
  /** Servicing facility NPI. */
  facility: string;
  /** First date of service, MM/DD/YYYY. */
  from: string;
  /** Last date of service, MM/DD/YYYY. */
  to: string;
  /** Current determination, such as "Approved" or "Pended - Clinical Review". */
  status: string;
  /** The Availity reference this came from, for a request handed over to a vendor. */
  vendorRef: string | null;
  /** Status changes, each `[when, event, detail]`. */
  history: string[][];
  /** Clinical notes on file. */
  notes: string;
  /** Determination letter text. */
  letter: string;
  /** The clinical document uploaded with the request, if any. */
  attachment?: Attachment | null;
}
/** What has been chosen so far in a RadMD request. */
export interface PatientSelection {
  /** The patient. */
  member: Member;
  /** Health plan option value. */
  plan: string;
  /** Ordering physician, once chosen. */
  physician?: Physician;
  /** Procedure option value, once chosen. */
  procedure?: string;
  /** CPT code, once chosen. */
  cpt?: string;
}
/** A Carelon order being filled in, kept across the clinical-question pages. */
export interface Order {
  /** Patient's member ID. */
  member: string;
  /** Health plan name. */
  payer: string;
  /** Ordering provider NPI. */
  provider: string;
  /** Servicing facility NPI. */
  facility: string;
  /** Procedure (CPT) code. */
  cpt: string;
  /** Diagnosis (ICD-10) code. */
  icd: string;
  /** Date of service as typed. */
  serviceDate: string;
  /** Where the order started: "ProviderPortal", or "Availity" for a hand-over. */
  via: string;
  /** The Availity reference, for a hand-over. */
  ref?: string;
  /** Clinical question answers by question name. */
  answers?: Fields;
  /** The uploaded clinical document, by name and size. Its contents are discarded. */
  attachment?: Attachment | null;
  /** Whether the documents step is done (uploaded or skipped). */
  docsDone?: boolean;
}
/** A file a portal received: enough to check an upload arrived, without keeping its contents. */
export interface Attachment {
  /** Filename the browser sent. */
  name: string;
  /** Size of the file's contents, in bytes. */
  bytes: number;
}
/** Per-session workflow state. Typed so a misspelled field fails the type check. */
export interface SessionData {
  /** Chosen verification factor: `totp`, `email` or `sms`. */
  method?: string;
  /** Whether Availity's first-visit notice was shown. */
  seenNotice?: boolean;
  /** Availity organization the user acts for. */
  org?: string;
  /** Member IDs Availity already showed a saved-draft warning for. */
  drafted?: Record<string, boolean>;
  /** RadMD request in progress. */
  radmdPatient?: PatientSelection;
  /** Carelon order in progress. */
  order?: Order | null;
}
/** A browser's session on one portal. */
export interface Session {
  /** The portal it belongs to. */
  portal: Portal;
  /** Username, lowercase. */
  user: string;
  /** Display name, once known. */
  name?: string;
  /** Sign-in progress: `password`, `mfa`, then `in`. */
  stage: string;
  /** When it expires without activity, in epoch milliseconds. */
  expires: number;
  /** Workflow state. */
  data: SessionData;
}
/** A verification email or text, as shown in the local inbox. */
export interface Message {
  /** Email address or phone number. */
  to: string;
  /** `email` or `sms`. */
  channel: string;
  /** Subject line. */
  subject: string;
  /** Message text, including the code. */
  body: string;
  /** When it was sent, in epoch milliseconds. */
  at: number;
  /** Delivery progress: `pending`, `delivered`, `failed`, or the provider's acceptance. */
  delivery?: string;
  /** The provider's message ID, when it returns one. */
  providerId?: string;
}
/** A route handler. */
export type Handler = (req: Request, res: Response) => unknown;
/** A clinical question: `[field name, question text, answer options]`. */
export type Question = [string, string, string[]];
