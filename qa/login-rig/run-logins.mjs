#!/usr/bin/env node
/**
 * Walks one persona through every login path this server owns, against the
 * Keycloak in docker-compose.yml rather than a fixture that agrees with us:
 * password, TOTP, account lockout, and the Mailpit relay the `email` factor
 * polls.
 *
 * Keycloak's seed is the raw string "12345678901234567890", whose base32 form
 * is the RFC 6238 SHA-1 seed already pinned in
 * server/tests/unit/modules/challenges/totp.test.ts — so a code this rig
 * accepts is a code those vectors describe.
 */

import { spawn } from 'child_process';
import { once } from 'events';
import { mkdtempSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

process.env.OYA_DATA_DIR ||= mkdtempSync(join(tmpdir(), 'oya-rig-'));
// Keycloak and Mailpit are on loopback, which net-guard refuses by default.
process.env.OYA_ALLOW_PRIVATE_TARGETS = 'true';

const credentials = await import('../../server/src/modules/personas/credentials.ts');
const mfa = await import('../../server/src/modules/challenges/mfa.ts');
const login = await import('../../server/src/modules/challenges/login.ts');
const { CDPDriver } = await import('../../server/src/drivers/cdp.ts');

const KC = process.env.KC_URL || 'http://127.0.0.1:8080';
const MAILPIT = process.env.MAILPIT_URL || 'http://127.0.0.1:8025';
const REALM = 'oya-test';
// The authorization-code flow on a plain public client: Keycloak renders the
// login form server-side, so the page an agent lands on is the form itself and
// not a SPA that redirects a moment later.
const REDIRECT = `${KC}/realms/${REALM}/`;
const PORTAL =
  `${KC}/realms/${REALM}/protocol/openid-connect/auth` +
  `?client_id=portal&response_type=code&scope=openid&redirect_uri=${encodeURIComponent(REDIRECT)}`;
const SEED = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const PASSWORD = 'hunter2-secret';
const ALICE = 'p-rig-alice0001';
const BOB = 'p-rig-bob00001';

let passed = 0,
  failed = 0;
/** Reports one rule and tallies it. */
const assert = (c, label) => {
  console.log(`  ${c ? '✅' : '❌'} ${label}`);
  c ? passed++ : failed++;
};

/** An admin token, for putting the lockout fixture back as it was. */
async function adminToken() {
  const body = new URLSearchParams({
    grant_type: 'password', client_id: 'admin-cli', username: 'admin', password: 'admin',
  });
  const res = await fetch(`${KC}/realms/master/protocol/openid-connect/token`, { method: 'POST', body });
  return (await res.json()).access_token;
}

/** Whether Keycloak still lets an account sign in. */
async function enabled(username) {
  const token = await adminToken();
  const headers = { Authorization: `Bearer ${token}` };
  const found = await fetch(`${KC}/admin/realms/${REALM}/users?username=${username}`, { headers });
  const [user] = await found.json();
  return !!user?.enabled;
}

/** Re-enables bob and clears his failure count, so the rig runs twice the same. */
async function resetLockout() {
  const token = await adminToken();
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const found = await fetch(`${KC}/admin/realms/${REALM}/users?username=bob`, { headers });
  const [user] = await found.json();
  if (!user) return false;
  await fetch(`${KC}/admin/realms/${REALM}/attack-detection/brute-force/users/${user.id}`, { method: 'DELETE', headers });
  await fetch(`${KC}/admin/realms/${REALM}/users/${user.id}`, {
    method: 'PUT', headers, body: JSON.stringify({ enabled: true }),
  });
  return true;
}

/** Headless Chrome, and the websocket it prints. */
async function startChrome(dir) {
  const bin = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find(existsSync);
  if (!bin) return null;
  const child = spawn(
    bin,
    ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
     `--user-data-dir=${dir}`, 'about:blank'],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const wsUrl = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error('Chrome did not start')), 20_000);
    child.stderr.on('data', (d) => {
      out += d;
      const m = out.match(/ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-f0-9-]+/);
      if (m) (clearTimeout(timer), resolve(m[0]));
    });
    child.once('error', reject);
  });
  return { child, wsUrl };
}

console.log('\n0️⃣  The rig is up...');
const realm = await fetch(`${KC}/realms/${REALM}`).then((r) => r.status).catch(() => 0);
assert(realm === 200, `Keycloak realm ${REALM} answers (http ${realm})`);
const mail = await fetch(`${MAILPIT}/api/v1/messages`).then((r) => r.status).catch(() => 0);
// Mailpit only exists in the compose rig; on the JVM path there is no mail to
// catch, and the email factor was never Keycloak's to cover anyway.
if (mail) assert(mail === 200, `Mailpit's JSON API answers — the shape the email factor polls`);
else console.log('  ⏭  no Mailpit on this path; the email factor stays covered by login-auto.test.js');
await resetLockout();

console.log('\n1️⃣  The persona is given a login and a TOTP factor...');
credentials.set(ALICE, '127.0.0.1', { username: 'alice', password: PASSWORD });
await mfa.set(ALICE, { type: 'totp', secret: SEED }, '127.0.0.1');
credentials.set(BOB, '127.0.0.1', { username: 'bob', password: 'wrong-password' });
assert(mfa.describe(ALICE, '127.0.0.1').type === 'totp', 'the site factor is filed as totp');

const chromeDir = mkdtempSync(join(tmpdir(), 'oya-rig-chrome-'));
const started = await startChrome(chromeDir);
if (!started) {
  console.log('\n⏭  No Chrome binary; the live half is skipped.');
  process.exit(failed ? 1 : 0);
}

let driver;
try {
  driver = await new CDPDriver({ wsUrl: started.wsUrl, provider: 'chrome' }).connect();
  const evaluate = (expr) => driver.evaluateMain(expr);
  const href = () => driver.evaluateMain('location.href');
  const bodyText = () => driver.evaluateMain('document.body.innerText.slice(0, 400)');

  console.log("\n2️⃣  Keycloak's own login form is found and filled...");
  await driver.send('navigate', { url: PORTAL });
  const signedIn = await login.complete(evaluate, ALICE, { domain: '127.0.0.1', browserId: 'rig-1' });
  assert(signedIn.completed, `the password was accepted (${signedIn.error || 'ok'})`);
  assert(signedIn.username === 'alice', 'the result names the account, never the password');
  assert(!JSON.stringify(signedIn).includes('hunter2'), 'and the password is not in the result');

  console.log('\n3️⃣  The authenticator prompt is answered with a generated code...');
  const code = await mfa.complete(evaluate, ALICE, { domain: '127.0.0.1' });
  assert(code.present, 'Keycloak\'s one-time-code prompt was detected');
  assert(code.method === 'totp', `the totp factor answered it (method=${code.method})`);
  assert(code.filled && code.submitted, 'the code was typed in and submitted');
  assert(code.completed, `and a real IAM accepted it (${code.error || 'ok'})`);
  const landed = await href();
  assert(/[?&]code=/.test(landed), `Keycloak handed back an authorization code (${landed.slice(0, 80)}…)`);
  assert(!JSON.stringify(code).includes(SEED), 'the seed never appears in the result');

  console.log('\n4️⃣  A wrong password locks the account instead of hammering it...');
  // alice's session is still live, and Keycloak would hand back a code rather
  // than a form. Signing out is what puts a login page in front of bob.
  await driver.conn.send('Network.clearBrowserCookies', {}, driver.sessionId);
  await driver.send('navigate', { url: PORTAL });
  const bad1 = await login.complete(evaluate, BOB, { domain: '127.0.0.1', browserId: 'rig-lock-1' });
  if (!(bad1.rejected && !bad1.completed)) console.log(`     bad1: ${JSON.stringify(bad1)}`);
  assert(bad1.rejected && !bad1.completed, 'the first refusal is reported, not retried into');
  const again = await login.complete(evaluate, BOB, { domain: '127.0.0.1', browserId: 'rig-lock-1' });
  if (!(again.rejected && !again.completed)) console.log(`     again: ${JSON.stringify(again)}`);
  assert(again.rejected && !again.completed, 'the same browser will not submit a refused password twice');
  await driver.send('navigate', { url: PORTAL });
  await login.complete(evaluate, BOB, { domain: '127.0.0.1', browserId: 'rig-lock-2' });
  assert(!(await enabled('bob')), 'Keycloak disabled the account after its second refusal');

  // Keycloak answers a locked account with the same "Invalid username or
  // password." it gives a wrong one, on purpose: saying otherwise tells an
  // attacker the account exists. So `locked` cannot fire here, and the thing
  // standing between an agent and a support ticket is the attempt budget.
  await driver.send('navigate', { url: PORTAL });
  const third = await login.complete(evaluate, BOB, { domain: '127.0.0.1', browserId: 'rig-lock-1', liveViewUrl: '/live/x' });
  assert(!third.completed, 'a third pass on the same browser still does not report success');
  assert(
    third.rejected || third.exhausted,
    `it stops on the refusal or the spent budget (rejected=${third.rejected}, exhausted=${third.exhausted})`,
  );
  assert(!/locked/i.test(await bodyText()), 'and no lockout was invented from a page that never said so');
} catch (e) {
  console.log(`  ❌ threw: ${e.message}`);
  failed++;
} finally {
  driver?.close();
  const exited = once(started.child, 'exit');
  started.child.kill('SIGTERM');
  await exited;
  await resetLockout().catch(() => {});
}

console.log(`\n${failed ? '❌' : '✅'} ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
