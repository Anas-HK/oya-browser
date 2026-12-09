#!/usr/bin/env node
/**
 * The login shapes Keycloak cannot show, driven against a fixture portal:
 * an account-first page, a challenge with one box per digit, a CAPTCHA standing
 * in front of a form, and a page that names a lockout.
 *
 * Nothing here solves a CAPTCHA. The rule under test is the one that matters
 * for an unattended run: notice it and hand over, rather than loop on the form
 * behind it.
 */

import { createServer } from 'http';
import { spawn } from 'child_process';
import { once } from 'events';
import { mkdtempSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

process.env.OYA_DATA_DIR ||= mkdtempSync(join(tmpdir(), 'oya-shapes-'));
process.env.OYA_ALLOW_PRIVATE_TARGETS = 'true';

const credentials = await import('../../server/src/modules/personas/credentials.ts');
const mfa = await import('../../server/src/modules/challenges/mfa.ts');
const login = await import('../../server/src/modules/challenges/login.ts');
const captcha = await import('../../server/src/modules/challenges/captcha.ts');
const { CDPDriver } = await import('../../server/src/drivers/cdp.ts');

const PERSONA = 'p-shapes00000001';
const SEED = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const PASSWORD = 'hunter2-secret';

let passed = 0,
  failed = 0;
/** Reports one rule and tallies it. */
const assert = (c, label) => {
  console.log(`  ${c ? '✅' : '❌'} ${label}`);
  c ? passed++ : failed++;
};

const page = (body, title = 'portal') => `<!doctype html><title>${title}</title>${body}`;

/** Microsoft and Okta ask for the account first and the password after Next. */
const accountPage = () =>
  page(`<h1>Sign in</h1><form method="POST" action="/two-step/password">
  <input name="loginfmt" type="email" placeholder="Email or username" autocomplete="username">
  <button type="submit">Next</button></form>`);

const passwordPage = (who) =>
  page(`<h1>Sign in</h1><p>${who}</p><form method="POST" action="/two-step/done">
  <input name="username" type="hidden" value="${who}">
  <button type="button" id="reveal" aria-label="Show password"></button>
  <input name="passwd" type="password" placeholder="Password">
  <button type="submit">Sign in</button></form>`);

/** One box per digit, which is what a portal's segmented code prompt looks like. */
const segmentedPage = () =>
  page(
    `<p>Enter the 6-digit verification code from your authenticator app.</p>
<form method="POST" action="/segmented/verify">${
      [0, 1, 2, 3, 4, 5]
        .map((i) => `<input name="d${i}" inputmode="numeric" maxlength="1" aria-label="Digit ${i + 1}">`)
        .join('')
    }<button type="submit">Verify</button></form>`,
    'portal — verify',
  );

/** A challenge in front of the form, the shape a run must not walk past. */
const captchaPage = () =>
  page(`<h1>Sign in</h1>
<div class="g-recaptcha" data-sitekey="6Le-wvkSVVABCPBMRTvw0Q4Muexq1bi0os1x1111"></div>
<form method="POST" action="/login"><input name="user" placeholder="User ID">
<input name="pass" type="password" placeholder="Password"><button type="submit">Log In</button></form>`);

const lockedPage = () =>
  page(`<p class="err">This account is locked. Contact your administrator.</p>
<form method="POST" action="/login"><input name="user" placeholder="User ID">
<input name="pass" type="password" placeholder="Password"><button type="submit">Log In</button></form>`);

/** Codes the fixture was sent, so a wrong or repeated one is visible. */
const submitted = [];
/** Whether the two-step flow reached its end. */
let signedIn = false;

/** Reads a urlencoded body. */
async function body(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return new URLSearchParams(raw);
}

const routes = {
  '/two-step': () => accountPage(),
  '/segmented': () => segmentedPage(),
  '/captcha-login': () => captchaPage(),
  '/locked': () => lockedPage(),
};

const site = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  res.writeHead(200, { 'Content-Type': 'text/html' });
  if (req.method === 'GET') {
    return res.end(Object.hasOwn(routes, pathname) ? routes[pathname]() : accountPage());
  }
  const params = await body(req);
  if (pathname === '/two-step/password') return res.end(passwordPage(params.get('loginfmt') || ''));
  if (pathname === '/two-step/done') {
    signedIn = params.get('passwd') === PASSWORD;
    return res.end(page(signedIn ? '<h1>Signed in</h1>' : '<h1>Nope</h1>', signedIn ? 'Signed in' : 'portal'));
  }
  if (pathname === '/segmented/verify') {
    const code = [0, 1, 2, 3, 4, 5].map((i) => params.get(`d${i}`) || '').join('');
    submitted.push(code);
    return res.end(page('<h1>Code accepted</h1>', 'Code accepted'));
  }
  return res.end(accountPage());
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${site.address().port}`;

console.log('\n1️⃣  The persona is given a login and a factor...');
credentials.set(PERSONA, '127.0.0.1', { username: 'alice@oya-test.local', password: PASSWORD });
await mfa.set(PERSONA, { type: 'totp', secret: SEED }, '127.0.0.1');
assert(mfa.describe(PERSONA, '127.0.0.1').type === 'totp', 'the site factor is filed as totp');

const chromeBin = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find(existsSync);
if (!chromeBin) {
  console.log('\n⏭  No Chrome binary; the live half is skipped.');
  await new Promise((r) => site.close(r));
  process.exit(failed ? 1 : 0);
}
const profile = mkdtempSync(join(tmpdir(), 'oya-shapes-chrome-'));
const chrome = spawn(
  chromeBin,
  ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
   `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: ['ignore', 'ignore', 'pipe'] },
);
const wsUrl = await new Promise((resolve, reject) => {
  let out = '';
  const timer = setTimeout(() => reject(new Error('Chrome did not start')), 20_000);
  chrome.stderr.on('data', (d) => {
    out += d;
    const m = out.match(/ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-f0-9-]+/);
    if (m) (clearTimeout(timer), resolve(m[0]));
  });
  chrome.once('error', reject);
});

let driver;
try {
  driver = await new CDPDriver({ wsUrl, provider: 'chrome' }).connect();
  const evaluate = (expr) => driver.evaluateMain(expr);
  const title = () => driver.evaluateMain('document.title');
  const opts = { domain: '127.0.0.1', browserId: 'shapes' };

  console.log('\n2️⃣  An account-first page, the Microsoft and Okta shape...');
  await driver.send('navigate', { url: `${base}/two-step` });
  const step1 = await login.complete(evaluate, PERSONA, opts);
  assert(step1.method === 'username' && step1.completed, `the account page was answered (method=${step1.method})`);
  const step2 = await login.complete(evaluate, PERSONA, opts);
  assert(step2.method === 'credentials' && step2.completed, `the password page after it was too (${step2.error || 'ok'})`);
  assert(signedIn, 'the fixture received the right password');
  assert((await title()) === 'Signed in', 'and the portal is showing the signed-in page');

  console.log('\n3️⃣  A code prompt with one box per digit...');
  await driver.send('navigate', { url: `${base}/segmented` });
  const seg = await mfa.complete(evaluate, PERSONA, { domain: '127.0.0.1' });
  assert(seg.present && seg.method === 'totp', `the segmented prompt was detected (method=${seg.method})`);
  assert(seg.filled && seg.submitted, 'a digit went into each box and the form was submitted');
  assert(submitted.length === 1 && /^\d{6}$/.test(submitted[0]), `six digits arrived in order (${submitted[0]})`);
  assert(seg.completed, `and the prompt cleared (${seg.error || 'ok'})`);

  console.log('\n4️⃣  A CAPTCHA in front of the form is noticed, not walked past...');
  await driver.send('navigate', { url: `${base}/captcha-login` });
  const seen = await captcha.handle(evaluate, { solve: false });
  assert(seen.present && seen.type === 'recaptcha_v2', `the challenge was found (type=${seen.type})`);
  assert(!seen.solved && seen.method === 'none', 'and left unsolved, because solving was not asked for');
  const noSolver = await captcha.handle(evaluate, { solve: true, env: {} });
  assert(
    !noSolver.solved && /no captcha solver configured/i.test(noSolver.error || ''),
    'with no solver configured it says so instead of pretending',
  );

  console.log('\n5️⃣  A page that names a lockout stops everything...');
  await driver.send('navigate', { url: `${base}/locked` });
  const locked = await login.complete(evaluate, PERSONA, { ...opts, browserId: 'shapes-lock', liveViewUrl: '/live/x' });
  assert(locked.locked && locked.method === 'handoff', `a lockout is a handoff (locked=${locked.locked})`);
  assert(locked.liveViewUrl === '/live/x', 'and it hands over with somewhere to go');
} catch (e) {
  console.log(`  ❌ threw: ${e.message}`);
  failed++;
} finally {
  driver?.close();
  const exited = once(chrome, 'exit');
  chrome.kill('SIGTERM');
  await exited;
  await new Promise((r) => site.close(r));
}

console.log(`\n${failed ? '❌' : '✅'} ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
