/** Shapes shared by the delivery providers, and the seams tests replace. */
import type { DELIVERY } from './config.ts';

/** Delivery settings, as read from the environment. */
export type DeliveryConfig = typeof DELIVERY;

/** SMTP connection settings the Gmail provider opens a transport with. */
export interface SmtpOptions {
  /** Well-known service name understood by nodemailer. */
  service: string;
  /** Account and app password. */
  auth: { user: string; pass: string };
  /** Milliseconds to wait for the connection. */
  connectionTimeout: number;
  /** Milliseconds of socket inactivity before giving up. */
  socketTimeout: number;
}

/** One email as the Gmail provider sends it. */
export interface MailPayload {
  /** Sender name and address. */
  from: { name: string; address: string };
  /** Recipient address. */
  to: string;
  /** Subject line. */
  subject: string;
  /** Plain-text body. */
  text: string;
}

/** The part of an SMTP transport the Gmail provider uses. */
export interface Mailer {
  /** Hand one email to the server. */
  sendMail(mail: MailPayload): Promise<unknown>;
}

/** Network seams. Production uses the real ones; tests pass fakes so nothing is sent. */
export interface Dependencies {
  /** Opens an SMTP transport (nodemailer's by default). */
  createTransport?: (options: SmtpOptions) => Mailer;
  /** Makes an HTTP request (global fetch by default). */
  fetch?: typeof fetch;
}

/** Reject incomplete provider settings before any network request. */
export function requireFields(config: DeliveryConfig, fields: (keyof DeliveryConfig)[]): void {
  if (fields.some((field) => !config[field])) throw new Error('Delivery configuration is incomplete');
}
