/** Mailpit captures local email without sending to an external mailbox. */
import { MAIL_URL } from '../core/config.ts';
import { DELIVERY_TIMEOUT_MS } from './config.ts';
import type { Message } from '../types/index.ts';
/** Construct a real email payload for the local inbox API. */
function options(message: Message): RequestInit {
  const From = { Email: 'no-reply@portals.mock.test', Name: 'MOCKED portals' },
    To = [{ Email: message.to }];
  const body = JSON.stringify({ From, To, Subject: message.subject, Text: message.body });
  const headers = { 'content-type': 'application/json' },
    signal = AbortSignal.timeout(DELIVERY_TIMEOUT_MS);
  return { method: 'POST', headers, body, signal };
}
/** Deliver to the optional inbox with observable failure state and no automatic retry. */
export async function deliverMail(message: Message, endpoint = MAIL_URL, transport = fetch) {
  if (!endpoint) return;
  try {
    await send(message, endpoint, transport);
    message.delivery = 'delivered';
  } catch {
    message.delivery = 'failed';
    console.error('[mock-mail] Inbox delivery failed.');
  }
}
/** Request acceptance is checked before changing the captured delivery status. */
async function send(message: Message, endpoint: string, transport: typeof fetch): Promise<void> {
  message.delivery = 'pending';
  const response = await transport(new URL('/api/v1/send', endpoint), options(message));
  if (!response.ok) throw new Error('Inbox rejected message');
}
