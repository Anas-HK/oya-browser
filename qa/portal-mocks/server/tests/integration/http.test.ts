/**
 * The portals over HTTP: starts the server on a spare port and walks every sign-in
 * (password, TOTP, emailed code, lockout), the Availity request through the vendor
 * hand-off to a submitted Carelon order, a RadMD request, and the case pages.
 * The tests share cookies and run in order.
 */
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { request } from 'node:http';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MAX_UPLOAD_BYTES, TRAINING_STARTS_PER_MINUTE } from '../../src/core/constants.ts';
import { ACCOUNTS, PASSWORD } from '../../src/fixtures/index.ts';
import { TOTP_STEP_MS, totpAt } from '../../src/core/index.ts';
import type { Portal } from '../../src/types/index.ts';

/** Port for this suite, apart from manual testing and the browser suite. */
const PORT = 4499;

/** Host name that routes a request to each portal. */
const HOST: Record<Portal, string> = {
  availity: 'availity.mock.localhost',
  carelon: 'providerportal.mock.localhost',
  radmd: 'radmd.mock.localhost',
};

/** Session cookie per portal, like a browser's cookie jar. */
type Jar = Partial<Record<Portal, string>>;

/** A parsed JSON reply. Assertions check the fields they need. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

/** What a test sees of a response. */
interface Reply {
  /** HTTP status. */
  status: number;
  /** Redirect target, when there is one. */
  location: string;
  /** Response body. */
  text: string;
  /** Response body parsed as JSON. */
  json(): Json;
}

/** One HTTP call to a portal, keeping that portal's session cookie in `jar`. */
function call(jar: Jar, portal: Portal, method: string, path: string, body?: object, type = 'application/json') {
  const data = body === undefined ? undefined : encode(body, type);
  const headers = {
    host: `${HOST[portal]}:${PORT}`,
    cookie: jar[portal] ?? '',
    ...(data ? { 'content-type': type } : {}),
  };
  return new Promise<Reply>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: PORT, method, path, headers }, (res) => {
      let text = '';
      res.on('data', (chunk: Buffer) => (text += chunk.toString()));
      res.on('end', () => {
        const cookie = res.headers['set-cookie']?.find((c) => c.startsWith(`mock_${portal}=`));
        if (cookie) jar[portal] = cookie.split(';')[0];
        resolve({
          status: res.statusCode ?? 0,
          location: res.headers.location ?? '',
          text,
          json: () => JSON.parse(text),
        });
      });
    });
    req.on('error', reject);
    req.end(data);
  });
}

/** A request body as JSON or as a url-encoded form. */
function encode(body: object, type: string): string {
  return type.includes('json') ? JSON.stringify(body) : new URLSearchParams(body as Record<string, string>).toString();
}

/** Post a url-encoded form, as a browser does. */
const form = (jar: Jar, portal: Portal, path: string, body: Record<string, string>) =>
  call(jar, portal, 'POST', path, body, 'application/x-www-form-urlencoded');

/** The current authenticator code for a portal's TOTP account. */
function code(portal: Portal): string {
  const account = ACCOUNTS[portal].find((a) => a.totp);
  assert.ok(account, `${portal} has no authenticator account`);
  return totpAt(account.totp, Math.floor(Date.now() / TOTP_STEP_MS));
}

/** The newest code emailed to an address, read from the test outbox. */
async function mailCode(jar: Jar, to: string): Promise<string> {
  const found = /\b(\d{6})\b/.exec((await call(jar, 'availity', 'GET', `/mock/outbox?to=${to}`)).text);
  assert.ok(found?.[1], `no code was emailed to ${to}`);
  return found[1];
}

let child: ChildProcess;

before(async () => {
  child = spawn(process.execPath, [fileURLToPath(new URL('../../src/app/server.ts', import.meta.url))], {
    env: {
      ...process.env,
      MOCK_EMAIL_PROVIDER: 'local',
      MOCK_SMS_PROVIDER: 'local',
      MOCK_MAIL_URL: '',
      MOCK_PORT: String(PORT),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  assert.ok(child.stdout);
  await once(child.stdout, 'data');
});

after(() => child.kill());

const jar: Jar = {};
test('availity: the login URL bounces to the sign-in app', async () => {
  const r = await call(jar, 'availity', 'GET', '/availity/web/public.elegant.login');
  assert.equal(r.status, 302);
  assert.match(r.location, /availity-fr-ui\/#\/login\?auth_id=/);
});
test('availity: a wrong password says how many attempts remain', async () => {
  const r = (await call(jar, 'availity', 'POST', '/api/login', { userId: 'provider1', password: 'nope' })).json();
  assert.match(r.error, /4 attempt/);
});
test('availity: password, then authenticator code, signs in', async () => {
  assert.equal(
    (await call(jar, 'availity', 'POST', '/api/login', { userId: 'provider1', password: PASSWORD })).json().next,
    '#/2sv',
  );
  assert.equal((await call(jar, 'availity', 'POST', '/api/2sv/choose', { method: 'totp' })).json().next, '#/code');
  assert.match((await call(jar, 'availity', 'POST', '/api/2sv/verify', { code: '000000' })).json().error, /incorrect/);
  assert.equal(
    (await call(jar, 'availity', 'POST', '/api/2sv/verify', { code: code('availity') })).json().next,
    '/public/apps/home/',
  );
  assert.match((await call(jar, 'availity', 'GET', '/public/apps/home/')).text, /Welcome, Dana/);
});
test('availity: an emailed code signs in the email-only account', async () => {
  const j = {};
  await call(j, 'availity', 'POST', '/api/login', { userId: 'provider2', password: PASSWORD });
  await call(j, 'availity', 'POST', '/api/2sv/choose', { method: 'email' });
  const r = (await call(j, 'availity', 'POST', '/api/2sv/verify', { code: await mailCode(j, 'sam@mock.test') })).json();
  assert.equal(r.next, '/public/apps/home/');
});
let handoff: URL;
test('availity: an Anthem imaging request hands over to the vendor', async () => {
  const found = (
    await call(jar, 'availity', 'POST', '/api/auth/patient', {
      memberId: 'J123456',
      dob: '03/08/1988',
      first: 'Moe',
      last: 'Kiswani',
    })
  ).json();
  assert.equal(found.matches[0].last, 'Kiswani');
  const q = {
    payer: 'Anthem Blue Cross Blue Shield of California',
    member: 'J123456',
    cpt: '70486',
    category: 'Diagnostic Imaging',
    icd: 'J32.0',
    provider: '9999999901',
    facility: '9999999902',
    serviceDate: '10/23/2026',
  };
  assert.equal((await call(jar, 'availity', 'POST', '/api/auth/submit', q)).json().duplicate, 'AUT-2026-004417');
  const r = (await call(jar, 'availity', 'POST', '/api/auth/submit', { ...q, force: true })).json();
  assert.match(r.handoff, /providerportal\.mock\.localhost:\d+\/sso\?token=/);
  handoff = new URL(r.handoff);
});
test('carelon: the SSO link opens the order once, answers decide the status', async () => {
  const j = {};
  const r = await call(j, 'carelon', 'GET', handoff.pathname + handoff.search);
  assert.equal(r.location, '/Order/Questions');
  assert.equal((await call({}, 'carelon', 'GET', handoff.pathname + handoff.search)).status, 403);
  const answers = {
    performed: 'No',
    duration: 'More than 12 weeks',
    conservative: 'Yes',
    surgical: 'Yes',
    complication: 'No',
  };
  for (const [k, v] of Object.entries(answers)) await form(j, 'carelon', '/Order/Questions', { [k]: v });
  await form(j, 'carelon', '/Order/Documents', { skip: 'Skip' });
  assert.match((await call(j, 'carelon', 'GET', '/Order/Questions')).text, /Submit Order/);
  assert.match((await form(j, 'carelon', '/Order/Submit', {})).text, /Status: <strong>Approved/);
});
test('carelon: username first, then password, then an emailed code', async () => {
  const j = {};
  assert.equal((await form(j, 'carelon', '/', { username: 'carelon1' })).location, '/Login/Password');
  assert.equal((await form(j, 'carelon', '/Login/Password', { password: PASSWORD })).location, '/Login/Verify');
  await form(j, 'carelon', '/Login/Verify', { method: 'email' });
  assert.equal(
    (await form(j, 'carelon', '/Login/Code', { otp: await mailCode(j, 'priya@mock.test') })).location,
    '/Home',
  );
});
test('carelon: the authenticator code works too', async () => {
  const j = {};
  await form(j, 'carelon', '/', { username: 'carelon1' });
  await form(j, 'carelon', '/Login/Password', { password: PASSWORD });
  await form(j, 'carelon', '/Login/Verify', { method: 'totp' });
  assert.equal((await form(j, 'carelon', '/Login/Code', { otp: code('carelon') })).location, '/Home');
});
test('radmd: Login.aspx then the emailed code, then a request gets a tracking number', async () => {
  const j = {};
  assert.equal(
    (await form(j, 'radmd', '/RadMD/Common/Login.aspx', { UserIdTextBox: 'radmd1', PasswordTextBox: PASSWORD }))
      .location,
    '/RadMD/Common/Verify.aspx',
  );
  assert.equal(
    (await form(j, 'radmd', '/RadMD/Common/Verify.aspx', { VerificationCode: await mailCode(j, 'jordan@mock.test') }))
      .location,
    '/RadMD/Common/UserMenu.aspx',
  );
  const r = (
    await call(j, 'radmd', 'POST', '/RadMD/api/submit', {
      payer: 'Blue Shield of California',
      member: 'BSC1234567',
      cpt: '73721',
      icd: 'M25.561',
      provider: '9999999903',
      facility: '9999999902',
      serviceDate: '10/10/2026',
      conservative: 'Yes',
      prior: 'No',
    })
  ).json();
  assert.match(r.ref, /^RAD-\d+-2026$/);
  assert.match((await call(j, 'radmd', 'GET', '/RadMD/Track.aspx')).text, new RegExp(r.ref));
  assert.match((await call({}, 'radmd', 'GET', `/RadMD/Common/Track.aspx?trackingID=${r.ref}`)).text, /Approved/);
});
test('summaries: a case page carries its notes and determination letter', async () => {
  const t = (await call(jar, 'availity', 'GET', '/public/apps/authorizations/inquiry/AUT-2026-004588')).text;
  assert.match(t, /id="clinical-notes"[^]*physical therapy/);
  assert.match(t, /id="letter"[^]*PENDED/);
});
test('the requests page shows what was submitted, without signing in', async () => {
  const page = await call({}, 'availity', 'GET', '/mock/requests');
  assert.equal(page.status, 200);
  assert.match(page.text, /Submitted requests/);
  assert.match(page.text, /CMB-\d+/);
  assert.match(page.text, /RAD-\d+/);
});
test('lockout: five wrong passwords lock the account', async () => {
  for (let i = 0; i < 5; i++)
    await form({}, 'radmd', '/RadMD/Common/Login.aspx', { UserIdTextBox: 'radmd1', PasswordTextBox: 'bad' });
  assert.match(
    (await form({}, 'radmd', '/RadMD/Common/Login.aspx', { UserIdTextBox: 'radmd1', PasswordTextBox: PASSWORD })).text,
    /locked/,
  );
});
test('reset: POST /mock/reset clears the lockout', async () => {
  await call({}, 'radmd', 'POST', '/mock/reset');
  assert.equal(
    (await form({}, 'radmd', '/RadMD/Common/Login.aspx', { UserIdTextBox: 'radmd1', PasswordTextBox: PASSWORD }))
      .status,
    302,
  );
});

test('public training opens each portal without a login cookie or access to staff routes', async () => {
  for (const portal of Object.keys(HOST) as Portal[]) {
    const jar: Jar = {};
    const start = await call(jar, portal, 'GET', '/showcase/start');
    const prefix = start.location.split('/').slice(0, 3).join('/');
    assert.match(prefix, /^\/showcase\/[\w-]+$/);
    assert.equal((await call(jar, portal, 'GET', start.location)).status, 200);
    assert.deepEqual(jar, {});
    for (const path of ['/mock/state', '/sso', '/api/login', '/mock/outbox'])
      assert.equal((await call(jar, portal, 'GET', prefix + path)).status, 404);
  }
});

test('simultaneous training requests cannot read each other’s submissions or staff records', async () => {
  const jar = {};
  const start = () => call(jar, 'availity', 'GET', '/showcase/start');
  const [a, b] = await Promise.all([start(), start()]);
  const prefix = (location: string) => location.split('/').slice(0, 3).join('/');
  assert.notEqual(a.location, b.location);
  const item = { member: 'SHOWCASE-FICTIONAL', payer: 'Aetna', cpt: '70450', force: 'yes' };
  const saved = await call(jar, 'availity', 'POST', prefix(a.location) + '/api/auth/submit', item);
  const ref: unknown = saved.json().ref;
  assert.ok(typeof ref === 'string' && ref.length > 0);
  const detail = '/public/apps/authorizations/inquiry/' + ref;
  assert.match((await call(jar, 'availity', 'GET', prefix(a.location) + detail)).text, /SHOWCASE-FICTIONAL/);
  assert.doesNotMatch((await call(jar, 'availity', 'GET', prefix(b.location) + detail)).text, /SHOWCASE-FICTIONAL/);
  assert.doesNotMatch((await call(jar, 'availity', 'GET', '/mock/state')).text, /SHOWCASE-FICTIONAL/);
});

test('a training workspace accepts only one of two concurrent submissions', async () => {
  const start = await call({}, 'radmd', 'GET', '/showcase/start');
  const prefix = start.location.split('/').slice(0, 3).join('/');
  const submit = () => call({}, 'radmd', 'POST', prefix + '/RadMD/api/submit', { member: 'FICTIONAL' });
  const replies = await Promise.all([submit(), submit()]);
  assert.equal(replies.filter((reply) => reply.status === 200).length, 1);
});

test('refuses oversized training attachments with 413', async () => {
  const first = await call({}, 'carelon', 'GET', '/showcase/start');
  const prefix = first.location.split('/').slice(0, 3).join('/');
  await call({}, 'carelon', 'POST', prefix + '/Order/New', {
    memberId: 'J123456',
    dob: '03/08/1988',
    cpt: '70486',
    payer: 'Anthem',
  });
  const upload = await call(
    {},
    'carelon',
    'POST',
    prefix + '/Order/Documents',
    { file: 'a'.repeat(MAX_UPLOAD_BYTES) },
    'application/x-www-form-urlencoded',
  );
  assert.equal(upload.status, 413);
});

test('excess starts are refused while earlier workspaces remain usable', async () => {
  const first = await call({}, 'radmd', 'GET', '/showcase/start');
  for (let i = 0; i < TRAINING_STARTS_PER_MINUTE; i++) await call({}, 'radmd', 'GET', '/showcase/start');
  assert.equal((await call({}, 'radmd', 'GET', '/showcase/start')).status, 429);
  assert.equal((await call({}, 'radmd', 'GET', first.location)).status, 200);
});

test('reset invalidates practice links and restores admission capacity', async () => {
  await call({}, 'availity', 'POST', '/mock/reset');
  const start = await call({}, 'availity', 'GET', '/showcase/start');
  assert.equal((await call({}, 'availity', 'GET', start.location)).status, 200);
  await call({}, 'availity', 'POST', '/mock/reset');
  assert.equal((await call({}, 'availity', 'GET', start.location)).status, 404);
});
