/** Replaceable provider dependencies make outbound delivery tests hermetic. */
import type { createTransport } from 'nodemailer';
import type { DELIVERY } from '../config/delivery.ts';
/** Validated environment shape shared by delivery strategies. */
export type DeliveryConfig = typeof DELIVERY;
/** Optional fakes are supplied only by tests. */
export interface Dependencies {
  /** SMTP transport factory, used for Gmail acceptance and rejection tests. */
  createTransport?: typeof createTransport;
  /** HTTP transport, used for Twilio response tests. */
  fetch?: typeof fetch;
}
/** Reject incomplete provider configuration before any network request. */
export function requireFields(config: DeliveryConfig, fields: (keyof DeliveryConfig)[]): void {
  if (fields.some((field) => !config[field])) throw new Error('Delivery configuration is incomplete');
}
