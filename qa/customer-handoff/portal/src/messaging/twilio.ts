/** Twilio Messaging adapter restricts delivery to the configured test phone. */
import { MAIL_TIMEOUT_MS } from '../core/constants.ts';
import type { Message } from '../types/index.ts';
import type { DeliveryConfig, Dependencies } from './types.ts';
import { requireFields } from './types.ts';
/** Require complete credentials and E.164 sender and recipient numbers. */
function validate(config: DeliveryConfig): void {
  requireFields(config, ['twilioSid', 'twilioToken', 'smsFrom', 'smsTo']);
  if (![config.smsFrom, config.smsTo].every((value) => /^\+[1-9]\d{7,14}$/.test(value)))
    throw new Error('Use international phone numbers');
}
/** Build a bounded provider request without logging its authorization header. */
function options(message: Message, config: DeliveryConfig): RequestInit {
  const authorization = 'Basic ' + Buffer.from(config.twilioSid + ':' + config.twilioToken).toString('base64');
  const headers = { authorization, 'content-type': 'application/x-www-form-urlencoded' };
  const body = new URLSearchParams({ From: config.smsFrom, To: config.smsTo, Body: message.body });
  return { method: 'POST', headers, body, signal: AbortSignal.timeout(MAIL_TIMEOUT_MS) };
}
/** Send once; the caller records failure rather than automatically duplicating an SMS. */
export async function twilio(message: Message, config: DeliveryConfig, dependencies: Dependencies): Promise<string> {
  validate(config);
  const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.twilioSid)}/Messages.json`;
  const response = await (dependencies.fetch || fetch)(url, options(message, config));
  if (!response.ok) throw new Error('Twilio rejected delivery');
  const result = (await response.json()) as { sid?: string };
  message.providerId = result.sid;
  return 'accepted by Twilio';
}
