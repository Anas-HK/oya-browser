/**
 * Self-check for the portal mocks: starts them on a spare port and walks every
 * sign-in (password, TOTP, emailed code, lockout), the Availity request through
 * the vendor hand-off to a submitted Carelon order, a RadMD request, and the
 * pages a summary is read from. Exits non-zero on the first broken rule.
 *
 *   node qa/portal-mocks/check.mjs
 */
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { ACCOUNTS, PASSWORD } from '../../src/fixtures/index.ts';
import { totpAt } from '../../src/core/index.ts';

const PORT = 4499;
const HOST = {
  availity: 'availity.mock.localhost',
  carelon: 'providerportal.mock.localhost',
  radmd: 'radmd.mock.localhost',
};

/** One HTTP call to a mock host, keeping that host's cookies in `jar`. */
function call(jar, portal, method, path, body, type = 'application/json') {
  const data =
    body == null ? null : type.includes('json') ? JSON.stringify(body) : new URLSearchParams(body).toString();
  const headers = {
    host: `${HOST[portal]}:${PORT}`,
    cookie: jar[portal] || '',
    ...(data ? { 'content-type': type } : {}),
  };
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: PORT, method, path, headers }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => {
        const set = res.headers['set-cookie']?.find((c) => c.startsWith(`mock_${portal}=`));
        if (set) jar[portal] = set.split(';')[0];
        resolve({ status: res.statusCode, location: res.headers.location, text, json: () => JSON.parse(text) });
      });
    });
    req.on('error', reject);
    req.end(data);
  });
}
const form = (jar, portal, path, body) => call(jar, portal, 'POST', path, body, 'application/x-www-form-urlencoded');
const code = (portal) => totpAt(ACCOUNTS[portal].find((a) => a.totp).totp, Math.floor(Date.now() / 30000));
const mailCode = async (jar, to) =>
  (await call(jar, 'availity', 'GET', `/mock/outbox?to=${to}`)).text.match(/\b(\d{6})\b/)[1];

let passed = 0;
/** Runs one rule, named after what it proves. */
async function rule(name, fn) {
  await fn();
  passed++;
  console.log(`  ok  ${name}`);
}

const child = spawn(process.execPath, [fileURLToPath(new URL('../../src/app/server.ts', import.meta.url))], {
  env: {
    ...process.env,
    MOCK_EMAIL_PROVIDER: 'local',
    MOCK_SMS_PROVIDER: 'local',
    MOCK_MAIL_URL: '',
    MOCK_PORT: String(PORT),
  },
  stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise((r) => child.stdout.once('data', r));
try {
  const jar = {};
  await rule('availity: the login URL bounces to the sign-in app', async () => {
    const r = await call(jar, 'availity', 'GET', '/availity/web/public.elegant.login');
    assert.equal(r.status, 302);
    assert.match(r.location, /availity-fr-ui\/#\/login\?auth_id=/);
  });
  await rule('availity: a wrong password says how many attempts remain', async () => {
    const r = (await call(jar, 'availity', 'POST', '/api/login', { userId: 'provider1', password: 'nope' })).json();
    assert.match(r.error, /4 attempt/);
  });
  await rule('availity: password, then authenticator code, signs in', async () => {
    assert.equal(
      (await call(jar, 'availity', 'POST', '/api/login', { userId: 'provider1', password: PASSWORD })).json().next,
      '#/2sv',
    );
    assert.equal((await call(jar, 'availity', 'POST', '/api/2sv/choose', { method: 'totp' })).json().next, '#/code');
    assert.match(
      (await call(jar, 'availity', 'POST', '/api/2sv/verify', { code: '000000' })).json().error,
      /incorrect/,
    );
    assert.equal(
      (await call(jar, 'availity', 'POST', '/api/2sv/verify', { code: code('availity') })).json().next,
      '/public/apps/home/',
    );
    assert.match((await call(jar, 'availity', 'GET', '/public/apps/home/')).text, /Welcome, Dana/);
  });
  await rule('availity: an emailed code signs in the email-only account', async () => {
    const j = {};
    await call(j, 'availity', 'POST', '/api/login', { userId: 'provider2', password: PASSWORD });
    await call(j, 'availity', 'POST', '/api/2sv/choose', { method: 'email' });
    const r = (
      await call(j, 'availity', 'POST', '/api/2sv/verify', { code: await mailCode(j, 'sam@mock.test') })
    ).json();
    assert.equal(r.next, '/public/apps/home/');
  });
  let handoff;
  await rule('availity: an Anthem imaging request hands over to the vendor', async () => {
    const found = (
      await call(jar, 'availity', 'POST', '/api/auth/patient', {
        memberId: 'JQU197A78052',
        dob: '03/08/1988',
        first: 'Allan',
        last: 'Cutler',
      })
    ).json();
    assert.equal(found.matches[0].last, 'Cutler');
    const q = {
      payer: 'Anthem Blue Cross Blue Shield of California',
      member: 'JQU197A78052',
      cpt: '70486',
      category: 'Diagnostic Imaging',
      icd: 'J32.0',
      provider: '1376589085',
      facility: '1417975483',
      serviceDate: '10/23/2026',
    };
    assert.equal((await call(jar, 'availity', 'POST', '/api/auth/submit', q)).json().duplicate, 'AUT-2026-004417');
    const r = (await call(jar, 'availity', 'POST', '/api/auth/submit', { ...q, force: true })).json();
    assert.match(r.handoff, /providerportal\.mock\.localhost:\d+\/sso\?token=/);
    handoff = new URL(r.handoff);
  });
  await rule('carelon: the SSO link opens the order once, answers decide the status', async () => {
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
  await rule('carelon: username first, then password, then an emailed code', async () => {
    const j = {};
    assert.equal((await form(j, 'carelon', '/', { username: 'carelon1' })).location, '/Login/Password');
    assert.equal((await form(j, 'carelon', '/Login/Password', { password: PASSWORD })).location, '/Login/Verify');
    await form(j, 'carelon', '/Login/Verify', { method: 'email' });
    assert.equal(
      (await form(j, 'carelon', '/Login/Code', { otp: await mailCode(j, 'priya@mock.test') })).location,
      '/Home',
    );
  });
  await rule('carelon: the authenticator code works too', async () => {
    const j = {};
    await form(j, 'carelon', '/', { username: 'carelon1' });
    await form(j, 'carelon', '/Login/Password', { password: PASSWORD });
    await form(j, 'carelon', '/Login/Verify', { method: 'totp' });
    assert.equal((await form(j, 'carelon', '/Login/Code', { otp: code('carelon') })).location, '/Home');
  });
  await rule('radmd: Login.aspx then the emailed code, then a request gets a tracking number', async () => {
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
        member: 'BSC77310045',
        cpt: '73721',
        icd: 'M25.561',
        provider: '1629071234',
        facility: '1417975483',
        serviceDate: '10/10/2026',
        conservative: 'Yes',
        prior: 'No',
      })
    ).json();
    assert.match(r.ref, /^RAD-\d+-2026$/);
    assert.match((await call(j, 'radmd', 'GET', '/RadMD/Track.aspx')).text, new RegExp(r.ref));
    assert.match((await call({}, 'radmd', 'GET', `/RadMD/Common/Track.aspx?trackingID=${r.ref}`)).text, /Approved/);
  });
  await rule('summaries: a case page carries its notes and determination letter', async () => {
    const t = (await call(jar, 'availity', 'GET', '/public/apps/authorizations/inquiry/AUT-2026-004588')).text;
    assert.match(t, /id="clinical-notes"[^]*physical therapy/);
    assert.match(t, /id="letter"[^]*PENDED/);
  });
  await rule('lockout: five wrong passwords lock the account', async () => {
    for (let i = 0; i < 5; i++)
      await form({}, 'radmd', '/RadMD/Common/Login.aspx', { UserIdTextBox: 'radmd1', PasswordTextBox: 'bad' });
    assert.match(
      (await form({}, 'radmd', '/RadMD/Common/Login.aspx', { UserIdTextBox: 'radmd1', PasswordTextBox: PASSWORD }))
        .text,
      /locked/,
    );
  });
  await rule('reset: POST /mock/reset clears the lockout', async () => {
    await call({}, 'radmd', 'POST', '/mock/reset');
    assert.equal(
      (await form({}, 'radmd', '/RadMD/Common/Login.aspx', { UserIdTextBox: 'radmd1', PasswordTextBox: PASSWORD }))
        .status,
      302,
    );
  });
  console.log(`\n${passed} rules passed`);
} finally {
  child.kill();
}
