/** Compose delivery strategies while exposing one stable message-delivery entry point. */
import { DELIVERY } from '../config/delivery.ts';
import type { Message } from '../types/index.ts';
import { gmail } from './gmail.ts';
import { deliverMail } from './mailpit.ts';
import { twilio } from './twilio.ts';
import type { DeliveryConfig, Dependencies } from './types.ts';
/** Strategy dispatch rejects a mismatched provider/channel pair. */
async function dispatch(message: Message, config: DeliveryConfig, dependencies: Dependencies) {
  const provider = config[message.channel === 'sms' ? 'sms' : 'email'];
  const handlers = { gmail, twilio };
  if (
    !Object.hasOwn(handlers, provider) ||
    (message.channel === 'email' ? provider !== 'gmail' : provider !== 'twilio')
  )
    throw new Error('Unsupported delivery provider');
  return handlers[provider as keyof typeof handlers](message, config, dependencies);
}
/** Record provider acceptance without interpreting it as confirmed end-device delivery. */
async function deliverExternal(message: Message, config: DeliveryConfig, dependencies: Dependencies): Promise<void> {
  message.delivery = 'pending';
  try {
    message.delivery = await dispatch(message, config, dependencies);
  } catch {
    message.delivery = 'failed';
    console.error('[mock-delivery] Delivery failed; check provider configuration. No retry was sent.');
  }
}
/** Local capture remains available when real delivery has not been enabled. */
export async function deliverMessage(message: Message, config = DELIVERY, deps: Dependencies = {}) {
  const provider = config[message.channel === 'sms' ? 'sms' : 'email'];
  if (provider === 'local') return message.channel === 'email' ? deliverMail(message) : undefined;
  await deliverExternal(message, config, deps);
}
