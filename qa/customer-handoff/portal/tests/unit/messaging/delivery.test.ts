/** Exercise provider boundaries without sending real messages or exposing credentials. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deliverMessage } from '../../../src/messaging/index.ts';
/** Fixture provider settings never identify a real mailbox or account. */
const config = {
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

test('Gmail sends only to the configured destination with app-password authentication', async () => {
  const message = { channel: 'email', to: 'ignored@example.test', subject: 'MOCKED code', body: '123456' };
  await deliverMessage(message, config, {
    createTransport: (options) => ({
      sendMail: async (mail) => {
        assert.equal(options.auth.pass, 'fixture');
        assert.equal(mail.to, config.emailTo);
        assert.equal(mail.text, '123456');
      },
    }),
  });
  assert.equal(message.delivery, 'accepted by Gmail');
});
test('Twilio uses configured sender and recipient and records acceptance', async () => {
  const message = { channel: 'sms', to: '+19999999999', body: 'MOCKED code 123456' };
  await deliverMessage(message, config, {
    fetch: async (url, options) => {
      assert.match(url, /api.twilio.com/);
      assert.equal(options.body.get('To'), config.smsTo);
      assert.equal(options.body.get('From'), config.smsFrom);
      return { ok: true, json: async () => ({ sid: 'SMfixture' }) };
    },
  });
  assert.equal(message.delivery, 'accepted by Twilio');
  assert.equal(message.providerId, 'SMfixture');
});
test('missing credentials fail without contacting Twilio', async () => {
  const message = { channel: 'sms' };
  await deliverMessage(message, { ...config, twilioToken: '' }, { fetch: () => assert.fail('must not send') });
  assert.equal(message.delivery, 'failed');
});
test('Twilio rejection is visible and never automatically retried', async () => {
  let calls = 0;
  const message = { channel: 'sms', body: 'MOCKED' };
  await deliverMessage(message, config, {
    fetch: async () => {
      calls++;
      return { ok: false, status: 401 };
    },
  });
  assert.equal(calls, 1);
  assert.equal(message.delivery, 'failed');
});
test('Gmail rejection is visible without retaining the provider exception', async () => {
  const message = { channel: 'email' };
  await deliverMessage(message, config, {
    createTransport: () => ({
      sendMail: async () => {
        throw Error('credential data');
      },
    }),
  });
  assert.equal(message.delivery, 'failed');
  assert.ok(!JSON.stringify(message).includes('credential data'));
});
test('local SMS never contacts an external provider', async () => {
  const message = { channel: 'sms' };
  await deliverMessage(message, { sms: 'local' }, { fetch: () => assert.fail('must not send') });
  assert.equal(message.delivery, undefined);
});
