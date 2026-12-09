/**
 * Unit tests for the Signal dependency check: the installed libsignal passes, and a build with a
 * console call anywhere in its own code is refused before WhatsApp runs on it.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import verify, { consoleCallsIn } from '../../../install/private-signal-logs.mjs';

/** A scratch package folder holding `files` (relative path -> source). */
function fakePackage(files: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'signal-'));
  for (const [name, source] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), source);
  }
  return dir;
}

describe('private-signal-logs', () => {
  it('accepts the installed libsignal, which never writes to the console', () => {
    assert.doesNotThrow(() => verify());
  });

  it('refuses a build that logs anywhere in its own code, naming the file', () => {
    const dir = fakePackage({ 'dist/cjs/session.js': 'console.info("Closing session", session);' });
    assert.throws(() => verify(dir), /review it before upgrading: .*session\.js/);
  });

  it("ignores the package's own node_modules and files that only mention console", () => {
    const dir = fakePackage({
      'dist/index.js': 'const note = "console"; export const consoleSafe = 1;',
      'node_modules/dep/index.js': 'console.log(1);',
    });
    assert.deepEqual(consoleCallsIn(dir), []);
  });
});
