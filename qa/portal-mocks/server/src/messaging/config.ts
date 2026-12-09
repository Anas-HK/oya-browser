/** Delivery settings, read once from the environment. Credentials never leave this process. */
/** Which provider sends each channel, and its credentials. */
export const DELIVERY = {
  /** Gmail is enabled explicitly after credentials and a recipient are supplied. */
  email: process.env.MOCK_EMAIL_PROVIDER || 'local',
  /** Twilio is enabled explicitly after credentials and a recipient are supplied. */
  sms: process.env.MOCK_SMS_PROVIDER || 'local',
  /** Account used to authenticate with Gmail SMTP. */
  gmailUser: process.env.GMAIL_USER || '',
  /** Google app password, never a normal Gmail sign-in password. */
  gmailPassword: (process.env.GMAIL_APP_PASSWORD || '').replace(/\s/g, ''),
  /** All fixture email accounts deliver only to this configured recipient. */
  emailTo: process.env.MOCK_EMAIL_TO || '',
  /** Twilio account credentials used only by server-side delivery. */
  twilioSid: process.env.TWILIO_ACCOUNT_SID || '',
  /** Twilio API authentication secret. */
  twilioToken: process.env.TWILIO_AUTH_TOKEN || '',
  /** SMS-capable Twilio sender in international format. */
  smsFrom: process.env.TWILIO_FROM_NUMBER || '',
  /** All fixture SMS accounts deliver only to this configured recipient. */
  smsTo: process.env.MOCK_SMS_TO || '',
};

/** How long to wait for a provider or the local inbox before giving up. */
export const DELIVERY_TIMEOUT_MS = 5_000;
