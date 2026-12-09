/** Import logins, end to end, from a FIXTURE Firefox profile in a scratch HOME (never the person's real browser). */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchApp } from './lib.mjs';
import { startServer, stopServer, rest, waitUntil, connected, PORT, KEY } from './stack.mjs';

const home = await mkdtemp(join(tmpdir(), 'oya-fixture-home-'));
const ff = join(home, 'Library', 'Application Support', 'Firefox');
await mkdir(join(ff, 'Profiles', 'fixture.default-release'), { recursive: true });
await writeFile(join(ff, 'profiles.ini'), '[Install1]\nDefault=Profiles/fixture.default-release\n\n[Profile0]\nName=default-release\nIsRelative=1\nPath=Profiles/fixture.default-release\n');
const far = (Date.now() + 86400000 * 30);
execFileSync('sqlite3', [join(ff, 'Profiles', 'fixture.default-release', 'cookies.sqlite'),
  `CREATE TABLE moz_cookies (name TEXT, value TEXT, host TEXT, path TEXT, expiry INTEGER, isSecure INTEGER, isHttpOnly INTEGER, sameSite INTEGER);
   INSERT INTO moz_cookies VALUES ('sid', 'fixture-session', '.fixture-site.test', '/', ${far}, 1, 1, 1);
   INSERT INTO moz_cookies VALUES ('pref', 'dark', 'app.fixture-site.test', '/', ${far}, 0, 0, 0);`]);

const server = await startServer(await mkdtemp(join(tmpdir(), 'oya-e2e-data-')));
const { app, shell } = await launchApp({ env: { HOME: home, OYA_SERVER_URL: `ws://127.0.0.1:${PORT}/ws`, OYA_API_KEY: KEY, OYA_AUTO_CONNECT: 'true' } });
let verdict = 'FAILED';
const mainLog = [];
for (const stream of [app.process().stdout, app.process().stderr]) stream.on('data', (d) => mainLog.push(String(d)));
try {
  await waitUntil(connected, 'the desktop to connect');
  await shell.click('#conn-pill');
  await shell.waitForTimeout(1500);
  console.log('1. sources:', await shell.evaluate(() => [...document.querySelectorAll('#import-source option')].map((o) => o.textContent)));
  await shell.selectOption('#import-source', 'firefox');
  await shell.click('#import-logins');
  shell.on('framenavigated', (f) => console.log('   shell navigated:', f.url().slice(-40)));
  for (let i = 0; i < 6; i++) { await shell.waitForTimeout(1000); console.log('   t+' + (i + 1) + 's', JSON.stringify(await shell.evaluate(() => [document.getElementById('import-status').textContent, document.getElementById('import-logins').disabled, LoginImport.running]).catch((e) => e.message))); }
  console.log('   personas:', ((await rest('/personas')).personas || []).map((p) => p.name));
  console.log('1b. status after 6s:', await shell.evaluate(() => [document.getElementById('import-status').textContent, document.getElementById('import-logins').disabled]));
  await waitUntil(async () => /Imported|import|failed|did not|Nothing/i.test(await shell.evaluate(() => document.getElementById('import-status').textContent)) && !(await shell.evaluate(() => document.getElementById('import-status').textContent)).startsWith('Reading'), 'the import to end', 60000);
  const status = await shell.evaluate(() => document.getElementById('import-status').textContent);
  console.log('2. status:', status);
  await shell.screenshot({ path: 'results-probe/import-done.png' });
  const personas = (await rest('/personas')).personas || [];
  console.log('3. personas:', personas.map((p) => `${p.name} [${p.login?.cookies ?? '?'} cookies: ${(p.login?.sites || []).join(',')}]`));
  assert.match(status, /^Imported Firefox: 1 profile, 2 cookies/);
  const mirrored = personas.find((p) => /Firefox/.test(p.name));
  assert.ok(mirrored, 'a persona was made from the Firefox profile');
  const jar = await rest(`/pool/cookies?persona=${mirrored.id}`);
  const imported = jar.cookies.filter((c) => /fixture-site/.test(c.domain));
  assert.deepEqual(imported.map((c) => `${c.name}=${c.value}`).sort(), ['pref=dark', 'sid=fixture-session']);
  // The home page reopens under the new persona and gets its own cookies: none may be the other persona's.
  const theirs = new Set((await rest('/pool/cookies')).cookies.map((c) => `${c.domain}|${c.name}|${c.value}`));
  const crossed = jar.cookies.filter((c) => theirs.has(`${c.domain}|${c.name}|${c.value}`));
  console.log('3b. cookies shared with the default persona:', crossed.map((c) => c.domain + ' ' + c.name + '=' + String(c.value).slice(0, 24)));
  // Google sets a few constants (SEARCH_SAMESITE) identically for everyone; an identifying cookie must never match.
  assert.equal(crossed.filter((c) => /^(NID|AEC|SID|__Secure-)/.test(c.name)).length, 0, 'no identifying cookie crossed between personas');
  await waitUntil(async () => [].concat(await rest('/browsers')).some((b) => b.persona === mirrored.id), 'the desktop to reconnect as the imported persona', 30000);
  console.log('4. the desktop now runs as', mirrored.name);
  verdict = 'PASSED';
} finally {
  console.log(`import logins end to end: ${verdict}`);
  if (verdict !== 'PASSED') console.log('APP LOG:\n' + mainLog.join('').split('\n').filter((l) => /oya\]|error|exception|mirror|TypeError/i.test(l)).slice(-14).join('\n'));
  if (verdict !== 'PASSED') console.log(server.log.join('').split('\n').slice(-30).join('\n'));
  await app.close().catch(() => {});
  await stopServer(server);
}
