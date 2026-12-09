/** Gmail SMTP adapter; only the configured recipient receives verification messages. */
import nodemailer from 'nodemailer';
import { MAIL_TIMEOUT_MS } from '../core/constants.ts';
import type { Message } from '../types/index.ts';
import type { DeliveryConfig, Dependencies } from './types.ts';
import { requireFields } from './types.ts';
/** App-password SMTP options use TLS and bounded connection lifetimes. */
function options(config: DeliveryConfig) {
  const auth = { user: config.gmailUser, pass: config.gmailPassword };
  return { service: 'gmail', auth, connectionTimeout: MAIL_TIMEOUT_MS, socketTimeout: MAIL_TIMEOUT_MS };
}
/** Email payload contains the code, never provider credentials or medical records. */
function payload(message: Message, config: DeliveryConfig) {
  const from = { name: 'MOCKED Portal Verification', address: config.gmailUser };
  return { from, to: config.emailTo, subject: message.subject, text: message.body };
}
/** Report provider acceptance separately from eventual mailbox receipt. */
export async function gmail(message: Message, config: DeliveryConfig, dependencies: Dependencies): Promise<string> {
  requireFields(config, ['gmailUser', 'gmailPassword', 'emailTo']);
  const factory = dependencies.createTransport || nodemailer.createTransport;
  await factory(options(config)).sendMail(payload(message, config));
  return 'accepted by Gmail';
}
