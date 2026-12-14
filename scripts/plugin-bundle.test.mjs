/**
 * The Claude plugin bundle lives in plugins/oya-browser, apart from the repo
 * root, because Anthropic's directory scans the whole plugin folder and refuses
 * any file over 5 MiB (the demo videos in assets/ are larger). The directory
 * also refuses, from an unverified publisher, a credential read from the
 * user's machine and download-and-run commands, so the bundle signs in with
 * OAuth and its skill copy has its own setup section. These tests keep the
 * bundle within those rules and in step with the root skill.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

/** Where the bundle lives, relative to the repo root the tests run from. */
const BUNDLE = 'plugins/oya-browser';

/** A repo file as text. */
const read = (path) => readFileSync(path, 'utf8');

test('the marketplace points its oya-browser plugin at the bundle folder', () => {
  const plugin = JSON.parse(read('.claude-plugin/marketplace.json')).plugins.find((p) => p.name === 'oya-browser');
  assert.equal(plugin.source, `./${BUNDLE}`);
});

test('the bundle has its manifest and the root no longer does', () => {
  assert.equal(JSON.parse(read(`${BUNDLE}/.claude-plugin/plugin.json`)).name, 'oya-browser');
  assert.equal(existsSync('.claude-plugin/plugin.json'), false);
});

/** The bundle's copy of the skill: cloud browsing only, unlike skills/oya-browser, which npx skills installs. */
const PLUGIN_SKILL = `${BUNDLE}/skills/oya-browser/SKILL.md`;

/**
 * What Anthropic's directory policy refused in v1.0.333 (Dec 2026): CAPTCHA solving, proxies and
 * stealth, stored-credential and one-time-code sign-in, and driving the user's own logged-in browser.
 */
const REFUSED_BY_DIRECTORY =
  /captcha|proxy|proxies|stealth|fingerprint|sign_in|complete_mfa|saved_logins|existing logins|TOTP|mailbox/i;

test('the bundle skill and manifests offer nothing the directory policy refuses', () => {
  for (const path of [PLUGIN_SKILL, `${BUNDLE}/.claude-plugin/plugin.json`, '.claude-plugin/marketplace.json']) {
    assert.doesNotMatch(read(path), REFUSED_BY_DIRECTORY, path);
  }
});

test('the bundle skill has no download-and-run command', () => {
  assert.doesNotMatch(read(PLUGIN_SKILL), /\|\s*(sudo\s+)?(z?sh|bash|iex)\b|\birm\s+https?:|install-desktop\.|hdiutil/);
});

test('the bundle skill front matter is plain lines, with no JSON metadata', () => {
  const front = read(PLUGIN_SKILL).split('---')[1];
  assert.doesNotMatch(front, /[{}]/);
  assert.match(front, /^name: oya-browser$/m);
});

test('the bundle MCP server signs in with OAuth and reads nothing from the user machine', () => {
  const manifest = read(`${BUNDLE}/.claude-plugin/plugin.json`);
  assert.doesNotMatch(manifest, /\$\{/);
  assert.equal(JSON.parse(manifest).mcpServers.oya.headers, undefined);
});

test('the release script stamps the version into the bundle manifest', () => {
  assert.match(read('k8s/scripts/release.sh'), new RegExp(`${BUNDLE}/\\.claude-plugin/plugin\\.json`));
});

/** The publisher imports one set of review cases for the bundled Oya Cloud server. */
const CODEX_BUNDLE = 'plugins/oya-browser-chatgpt';

test('the OpenAI ZIP supplies the required review cases in the publisher import format', () => {
  const manifest = JSON.parse(read(`${CODEX_BUNDLE}/.codex-plugin/plugin.json`));
  const cases = manifest.extensions['com.openai'].review.test_cases;
  assert.equal(cases.positive.length, 5);
  assert.equal(cases.negative.length, 3);
  for (const entry of [...cases.positive, ...cases.negative]) {
    assert.ok(entry.description.trim() && entry.prompt.trim() && entry.expected_behavior.trim());
  }
  for (const entry of cases.positive) assert.ok(entry.tools_triggered.trim());
  for (const entry of cases.negative) assert.ok(entry.description.includes(entry.prompt));
});

test('the OpenAI ZIP describes the authorization endpoints served by Oya Cloud', () => {
  const { mcpServers } = JSON.parse(read(`${CODEX_BUNDLE}/.mcp.json`));
  assert.deepEqual(Object.keys(mcpServers), ['oya-browser']);
  const { url, extensions } = mcpServers['oya-browser'];
  const { origin } = new URL(url);
  assert.deepEqual(extensions['com.openai'].auth, {
    type: 'oauth',
    authorizationUrl: `${origin}/authorize`,
    tokenUrl: `${origin}/token`,
    registrationUrl: `${origin}/register`,
    client: { mode: 'dcr' },
  });
});
