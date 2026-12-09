/** Gmail SMTP adapter; only the configured recipient receives verification messages. */
import nodemailer from 'nodemailer';
import { DELIVERY_TIMEOUT_MS } from './config.ts';
import type { Message } from '../types/index.ts';
import type { DeliveryConfig, Dependencies, MailPayload, SmtpOptions } from './types.ts';
import { requireFields } from './types.ts';
/** App-password SMTP options use TLS and bounded connection lifetimes. */
function options(config: DeliveryConfig): SmtpOptions {
  const auth = { user: config.gmailUser, pass: config.gmailPassword };
  return { service: 'gmail', auth, connectionTimeout: DELIVERY_TIMEOUT_MS, socketTimeout: DELIVERY_TIMEOUT_MS };
}
/** Email payload contains the code, never provider credentials or medical records. */
function payload(message: Message, config: DeliveryConfig): MailPayload {
  const from = { name: 'MOCKED Portal Verification', address: config.gmailUser };
  return { from, to: config.emailTo, subject: message.subject, text: message.body };
}
/** Report provider acceptance separately from eventual mailbox receipt. */
export async function gmail(message: Message, config: DeliveryConfig, dependencies: Dependencies): Promise<string> {
  requireFields(config, ['gmailUser', 'gmailPassword', 'emailTo']);
  const factory = dependencies.createTransport ?? ((smtp: SmtpOptions) => nodemailer.createTransport(smtp));
  await factory(options(config)).sendMail(payload(message, config));
  return 'accepted by Gmail';
}
