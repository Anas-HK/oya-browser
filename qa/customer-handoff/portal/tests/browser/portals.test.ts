/** Exercise the local mocks through real DOM interaction, with external requests blocked. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { PASSWORD, ACCOUNTS } from '../../src/fixtures/index.ts';
import { VIEWPORT, TIMEOUT_MS } from '../../src/core/constants.ts';
import { totpAt } from '../../src/core/index.ts';

/** Dedicated browser-test port, distinct from manual testing and the HTTP suite. */
const PORT = 4498;
/** RFC 6238 time step used by the mock authenticator. */
const TOTP_STEP_MS = 30000;
/** Portal origins preserve host-specific session and MFA boundaries. */
const origins = Object.fromEntries(
  ['availity', 'providerportal', 'radmd'].map((name) => [name, `http://${name}.mock.localhost:${PORT}`]),
);
/** Test-owned processes and browser context are closed even after failures. */
let server, browser, context;
/** Any attempted production call makes the suite fail. */
const external = [];
/** Browser-side errors indicate broken embedded scripts. */
const errors = [];

/** Wait for startup or fail promptly if the local server cannot bind. */
function ready(child) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Mock server startup timed out')), TIMEOUT_MS);
    child.once('error', reject);
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited: ${code}`));
    });
    child.stdout.once('data', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** Start isolated processes and reject every request outside the local mocks. */
before(async () => {
  if (!process.env.MOCK_EXTERNAL_SERVER)
    server = spawn(process.execPath, [fileURLToPath(new URL('../../src/app/server.ts', import.meta.url))], {
      env: {
        ...process.env,
        MOCK_EMAIL_PROVIDER: 'local',
        MOCK_SMS_PROVIDER: 'local',
        MOCK_MAIL_URL: '',
        MOCK_PORT: String(PORT),
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
  if (server) await ready(server);
  browser = await chromium.launch({
    ...(process.env.MOCK_CHROME ? { executablePath: process.env.MOCK_CHROME } : {}),
    headless: true,
  });
  context = await browser.newContext({ viewport: VIEWPORT });
  await context.route('**/*', (route) => localOnly(route));
  context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));
  await mkdir(new URL('../../test-results/screenshots/', import.meta.url), { recursive: true });
});

/** Enforce hermetic browser traffic while retaining genuine local HTTP requests. */
function localOnly(route) {
  const url = new URL(route.request().url());
  if (Object.values(origins).includes(url.origin)) return route.continue();
  external.push(url.href);
  return route.abort();
}

/** Release only resources created by this suite. */
after(async () => {
  await browser?.close();
  server?.kill();
});

/** Fill a set of public field IDs in page order. */
async function fill(page, values) {
  for (const [id, value] of Object.entries(values)) await page.locator(`[id="${id}"]`).fill(value);
}

/** Capture a mock page and assert its permanent fixture label. */
async function capture(page, name) {
  assert.match(await page.title(), /MOCKED/);
  assert.match(await page.locator('.fixture').innerText(), /MOCKED/);
  await page.screenshot({
    path: fileURLToPath(new URL(`../../test-results/screenshots/${name}.png`, import.meta.url)),
    fullPage: true,
  });
}

/** Use the authenticator account's current code without production services. */
function code(portal) {
  return totpAt(ACCOUNTS[portal].find((account) => account.totp).totp, Math.floor(Date.now() / TOTP_STEP_MS));
}

/** Advance a Carelon form using its visible submit control. */
async function next(page, name) {
  await Promise.all([page.waitForNavigation(), page.getByRole('button', { name, exact: true }).click()]);
}

/** Sign in to Carelon using the verified username name and fixture MFA flow. */
async function carelonLogin(page) {
  await page.goto(origins.providerportal);
  await capture(page, 'carelon-login');
  await page.locator('[name="asPrimary$ctl00$txtLoginId"]').fill('carelon1');
  await next(page, 'Next');
  await fill(page, { txtPassword: PASSWORD });
  await next(page, 'Sign In');
  await next(page, 'Continue');
  await page.locator('input[name=otp]').fill(code('carelon'));
  await next(page, 'Verify');
}

/** Complete an order's clinical questionnaire using explicit test answers. */
async function clinicalAnswers(page) {
  const answers = {
    performed: 'No',
    duration: 'More than 12 weeks',
    conservative: 'Yes',
    surgical: 'Yes',
    complication: 'No',
  };
  for (const [name, value] of Object.entries(answers)) {
    await page.locator(`input[name="${name}"][value="${value}"]`).check();
    await next(page, 'Next');
  }
  await next(page, 'Skip');
}

/** Submit the fixture's member, provider and code fields through native forms. */
async function carelonOrder(page) {
  await page.goto(`${origins.providerportal}/Order/New`);
  await page.locator('#plan').selectOption({ label: 'Anthem Blue Cross Blue Shield of California' });
  await fill(page, {
    member: 'JQU197A78052',
    dob: '03/08/1988',
    npi: '1376589085',
    fnpi: '1417975483',
    icd: 'J32.0',
    sdate: '10/23/2026',
  });
  await page.locator('#exam').selectOption('70486');
  await next(page, 'Continue');
  await clinicalAnswers(page);
  await capture(page, 'carelon-review');
  assert.match(await page.locator('body').innerText(), /Review your order/);
}

/** Verify review-only prompts can finish without accidentally submitting a request. */
test('Carelon verified login fields lead through MFA and all clinical steps to review', async () => {
  const page = await context.newPage();
  await carelonLogin(page);
  await carelonOrder(page);
  assert.equal((await (await page.request.get(`${origins.providerportal}/mock/state`)).json()).submitted.length, 0);
  await page.close();
});

/** Read the local email relay after RadMD sends its simulated verification code. */
async function radmdLogin(page) {
  await page.goto(origins.radmd);
  await capture(page, 'radmd-home');
  await page.locator('input[name=login]').click();
  await capture(page, 'radmd-login');
  await fill(page, { UserIdTextBox: 'radmd1', PasswordTextBox: PASSWORD });
  await next(page, 'Login');
  const mail = await (await page.request.get(`${origins.radmd}/mock/outbox?to=jordan@mock.test`)).text();
  await fill(page, { VerificationCode: mail.match(/\b\d{6}\b/)[0] });
  await next(page, 'Submit');
}

/** Advance RadMD's progressive sections without bypassing their client checks. */
async function continueSection(page, section) {
  await page.locator(`[data-go="${section}"]`).click();
}

/** Search and select a member and physician, rather than merely typing their identifiers. */
async function radmdMember(page) {
  await capture(page, 'radmd-patient');
  await fill(page, {
    PatientLastNameTextBox: 'Arai',
    PatientFirstNameTextBox: 'Kenji',
    PatientDobMonthTextBox: '07',
    PatientDobDayTextBox: '02',
    PatientDobYearTextBox: '1962',
    PatientIdTextBox: 'BSC77310045',
  });
  await page.locator('#HealthPlanDropDownList').selectOption('3');
  await page.locator('#ContinueToStep2Button').click();
  await page.waitForURL('**/RadMD/AuthRequest/Physician.aspx');
  await capture(page, 'radmd-physician');
  await fill(page, { PhysicianNpiTextBox: '1376589085' });
  await next(page, 'Search');
  await page.getByRole('link', { name: 'Charles Smith, MD', exact: true }).click();
}

/** Complete the exam and rendering details, including the asynchronous diagnosis lookup. */
async function radmdExam(page) {
  await page.waitForURL('**/AuthRequestStep3.aspx');
  await capture(page, 'radmd-step3');
  await page.locator('#AvailableExamsListBox').selectOption('208');
  await page.locator('#AddExamButton').click();
  await page.locator('#ContinueToStep4Button').click();
  await page.getByRole('link', { name: '73721', exact: true }).click();
  await page.locator('#ExamCategory').selectOption('MR');
  await page.locator('#Exam').selectOption('73721');
  await fill(page, { Icd: 'M25.561' });
  await page.locator('#IcdLookup').click();
  await page.locator('#IcdText').filter({ hasText: 'M25.561' }).waitFor();
  await continueSection(page, '3');
  await fill(page, {
    FacilityNpi: '1417975483',
    Dos: '10/23/2026',
    ContactName: 'Mock Operator',
    ContactPhone: '202-555-0100',
  });
  await continueSection(page, '4');
}

/** Exercise a complete RadMD review path and verify the untouched final action. */
test('RadMD observed patient and physician forms continue through the mock request to review', async () => {
  const page = await context.newPage();
  await radmdLogin(page);
  await page.getByRole('link', { name: /Exam or Specialty Procedure/ }).click();
  await radmdMember(page);
  await radmdExam(page);
  await page.locator('[name=prior][value=No]').check();
  await page.locator('[name=conservative][value=Yes]').check();
  await continueSection(page, '5');
  await capture(page, 'radmd-review');
  assert.match(await page.locator('#Review').innerText(), /BSC77310045/);
});

/** Confirm the Availity hash-based SPA works with public login selectors and MFA. */
test('Availity login SPA accepts the verified userId and password fields', async () => {
  const page = await context.newPage();
  await page.goto(origins.availity);
  await capture(page, 'availity-login');
  await fill(page, { userId: 'provider1', password: PASSWORD });
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.locator('#code').fill(code('availity'));
  await page.getByRole('button', { name: 'Verify', exact: true }).click();
  await page.waitForURL('**/public/apps/home/');
  await capture(page, 'availity-home');
  await page.goto(`${origins.availity}/public/apps/authorizations/`);
  assert.equal(await page.locator('.av-app-tile').count(), 5);
  await capture(page, 'availity-authorizations');
});

/** Fail the suite if rendered pages threw or attempted to contact production. */
test('all tested pages run locally without browser script errors or submissions', async () => {
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  const response = await context.request.get(`${origins.availity}/mock/state`);
  assert.deepEqual((await response.json()).submitted, []);
});

/** SMS uses the actual MFA forms and code verification on every mock portal. */
test('all three portals accept the SMS code generated by their visible MFA controls', async () => {
  const isolated = await browser.newContext();
  for (const portal of ['availity', 'carelon', 'radmd']) await smsLogin(isolated, portal);
  await isolated.close();
});
/** Reach the text-message choice using each portal's public sign-in fields. */
async function smsLogin(isolated, portal) {
  const page = await isolated.newPage(),
    host = portal === 'carelon' ? 'providerportal' : portal;
  await page.goto(origins[host] + (portal === 'radmd' ? '/RadMD/Common/Login.aspx' : '/'));
  if (portal === 'availity') {
    await fill(page, { userId: 'provider1', password: PASSWORD });
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.locator('[name=method][value=sms]').check();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
  }
  if (portal === 'carelon') {
    await page.locator('[name="asPrimary$ctl00$txtLoginId"]').fill('carelon1');
    await next(page, 'Next');
    await fill(page, { txtPassword: PASSWORD });
    await next(page, 'Sign In');
    await page.locator('[name=method][value=sms]').check();
    await next(page, 'Continue');
  }
  if (portal === 'radmd') {
    await fill(page, { UserIdTextBox: 'radmd1', PasswordTextBox: PASSWORD });
    await next(page, 'Login');
    await next(page, 'Send mock SMS');
  }
  await page
    .locator(portal === 'availity' ? '#code' : portal === 'carelon' ? '#otp' : '#VerificationCode')
    .waitFor({ state: 'visible' });
  const messages = await (await page.request.get(origins[host] + '/mock/messages')).json();
  const message = messages.filter((m) => m.channel === 'sms' && m.to === ACCOUNTS[portal][0].phone).at(-1);
  assert.ok(message);
  await page
    .locator(portal === 'availity' ? '#code' : portal === 'carelon' ? '#otp' : '#VerificationCode')
    .fill(message.body.match(/\b\d{6}\b/)[0]);
  await page.getByRole('button', { name: portal === 'radmd' ? 'Submit' : 'Verify', exact: true }).click();
  await page.waitForURL(
    portal === 'availity' ? '**/public/apps/home/' : portal === 'carelon' ? '**/Home' : '**/UserMenu.aspx',
  );
  await page.close();
}
