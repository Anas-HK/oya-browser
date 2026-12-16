/**
 * Unit tests for replaceFile: the file is replaced whole and owner-only, and a
 * write or rename that fails leaves the old file and no temporary file behind,
 * and a temporary name that is already taken is never deleted.
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { replaceFile } from '../../../../src/main/app/replace-file.ts';

describe('replaceFile', () => {
  let dir;
  let file;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oya-replace-'));
    file = path.join(dir, 'state.json');
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('writes a new file whole', () => {
    replaceFile(file, '{"a":1}');
    assert.equal(fs.readFileSync(file, 'utf8'), '{"a":1}');
    assert.deepEqual(fs.readdirSync(dir), ['state.json']);
  });

  it(
    'replaces a file an older version left open to others with an owner-only one',
    { skip: process.platform === 'win32' && 'Windows has no Unix modes' },
    () => {
      fs.writeFileSync(file, 'old', { mode: 0o644 });
      replaceFile(file, 'new');
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    },
  );

  it('throws a failed write and keeps the old file, with no temporary file left', (t) => {
    fs.writeFileSync(file, 'old');
    t.mock.method(fs, 'writeFileSync', () => {
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    });
    assert.throws(() => replaceFile(file, 'new'), { code: 'ENOSPC' });
    t.mock.restoreAll();
    assert.equal(fs.readFileSync(file, 'utf8'), 'old');
    assert.deepEqual(fs.readdirSync(dir), ['state.json']);
  });

  it('never deletes a file it did not create when the temporary name is taken', (t) => {
    fs.writeFileSync(file, 'old');
    t.mock.method(fs, 'openSync', () => {
      throw Object.assign(new Error('EEXIST: file already exists, open'), { code: 'EEXIST' });
    });
    const removed = t.mock.method(fs, 'unlinkSync', () => {});
    assert.throws(() => replaceFile(file, 'new'), { code: 'EEXIST' });
    assert.equal(removed.mock.callCount(), 0);
  });

  it('throws a refused rename and keeps the old file, with no temporary file left', (t) => {
    fs.writeFileSync(file, 'old');
    t.mock.method(fs, 'renameSync', () => {
      throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
    });
    assert.throws(() => replaceFile(file, 'new'), { code: 'EPERM' });
    t.mock.restoreAll();
    assert.equal(fs.readFileSync(file, 'utf8'), 'old');
    assert.deepEqual(fs.readdirSync(dir), ['state.json']);
  });
});
