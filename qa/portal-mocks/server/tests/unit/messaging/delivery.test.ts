/** Delivery providers, through fakes: nothing is sent and no credential leaks into a message. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deliverMessage } from '../../../src/messaging/index.ts';
import type { DeliveryConfig, Mailer } from '../../../src/messaging/types.ts';
import type { Message } from '../../../src/types/index.ts';

/** Provider settings that name no real mailbox or account. */
const config: DeliveryConfig = {
  email: 'gmail',
  sms: 'twilio',
  gmailUser: 'sender@example.test',
  gmailPassword: 'fixture',
  emailTo: 'recipient@example.test',
  twilioSid: 'ACfixture',
  twilioToken: 'fixture',
  smsFrom: '+12025550101',
  smsTo: '+12025550102',
};

/** A verification message on a channel, addressed to someone the providers must ignore. */
function message(channel: 'email' | 'sms'): Message {
  return { channel, to: 'ignored@example.test', subject: 'MOCKED code', body: 'MOCKED code 123456', at: 0 };
}

/** A fetch that fails the test if it is called. */
const noFetch: typeof fetch = () => assert.fail('must not send');

/** An SMTP transport whose sendMail throws, carrying a secret in the error. */
const failingMailer = (): Mailer => ({
  sendMail: () => Promise.reject(new Error('credential data')),
});

test('Gmail sends only to the configured destination with app-password authentication', async () => {
  const email = message('email');
  await deliverMessage(email, config, {
    createTransport: (options) => ({
      sendMail: async (mail) => {
        assert.equal(options.auth.pass, 'fixture');
        assert.equal(mail.to, config.emailTo);
        assert.equal(mail.text, email.body);
      },
    }),
  });
  assert.equal(email.delivery, 'accepted by Gmail');
});

test('Twilio uses configured sender and recipient and records acceptance', async () => {
  const sms = message('sms');
  await deliverMessage(sms, config, {
    fetch: async (url, options) => {
      const form = options?.body as URLSearchParams;
      assert.ok(typeof url === 'string');
      assert.match(url, /api\.twilio\.com/);
      assert.equal(form.get('To'), config.smsTo);
      assert.equal(form.get('From'), config.smsFrom);
      return Response.json({ sid: 'SMfixture' });
    },
  });
  assert.equal(sms.delivery, 'accepted by Twilio');
  assert.equal(sms.providerId, 'SMfixture');
});

test('missing credentials fail without contacting Twilio', async () => {
  const sms = message('sms');
  await deliverMessage(sms, { ...config, twilioToken: '' }, { fetch: noFetch });
  assert.equal(sms.delivery, 'failed');
});

test('Twilio rejection is visible and never automatically retried', async () => {
  let calls = 0;
  const sms = message('sms');
  await deliverMessage(sms, config, {
    fetch: async () => {
      calls++;
      return new Response(null, { status: 401 });
    },
  });
  assert.equal(calls, 1);
  assert.equal(sms.delivery, 'failed');
});

test('Gmail rejection is visible without retaining the provider exception', async () => {
  const email = message('email');
  await deliverMessage(email, config, { createTransport: failingMailer });
  assert.equal(email.delivery, 'failed');
  assert.ok(!JSON.stringify(email).includes('credential data'));
});

test('local SMS never contacts an external provider', async () => {
  const sms = message('sms');
  await deliverMessage(sms, { ...config, sms: 'local' }, { fetch: noFetch });
  assert.equal(sms.delivery, undefined);
});
