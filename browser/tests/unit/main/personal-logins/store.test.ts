/** Exercise real vault encryption and atomic replacement with an ephemeral keychain and synthetic inputs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { vaultFixture } from '../../support/login-vault.ts';
import { randomUUID } from 'node:crypto';
import { LoginStore } from '../../../../src/main/personal-logins/store.ts';
import { upsert } from '../../../../src/main/personal-logins/entries.ts';

const owner = { account: randomUUID(), partition: randomUUID() };
const entry = { origin: 'https://fixture.invalid', username: randomUUID(), password: randomUUID() };
const rows = upsert([], entry);

/** Inspect every persisted byte, including a write interrupted before rename. */
function verifySealed(file: string) {
  const data = fs.readFileSync(file);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  for (const marker of [...Object.values(owner), ...Object.values(entry)]) {
    assert.equal(data.includes(marker), false);
    assert.equal(file.includes(marker), false);
  }
}

test('a new process with the same keychain can read the encrypted file; a different keychain cannot', (t) => {
  const { root, safe, store, files } = vaultFixture(t);
  store.write(owner, '', rows);
  verifySealed(files()[0]);
  assert.equal(new LoginStore(root, safe).read(owner).rows[0].password === entry.password, true);
  assert.throws(() => new LoginStore(root, vaultFixture(t).safe).read(owner));
});

test('interrupted replacement leaves only the original ciphertext and never stages plaintext', (t) => {
  const { store, files } = vaultFixture(t);
  const first = store.write(owner, '', rows);
  let staged = false;
  t.mock.method(fs, 'renameSync', (file: string) => {
    verifySealed(file);
    staged = true;
    throw new Error('interrupted');
  });
  assert.throws(() => store.write(owner, first.revision, rows), /interrupted/);
  assert.ok(staged);
  assert.equal(files().length, 1);
  assert.equal(store.read(owner).revision, first.revision);
});

test('a missing keychain and basic_text both fail closed before writing anything', (t) => {
  const { root, safe, files } = vaultFixture(t);
  for (const backend of [
    null,
    { ...safe, isEncryptionAvailable: () => false },
    { ...safe, getSelectedStorageBackend: () => 'basic_text' as const },
  ]) {
    const store = new LoginStore(root, backend);
    assert.throws(() => store.write(owner, '', rows), /locked/);
    assert.throws(() => store.read(owner), /locked/);
  }
  assert.equal(files().length, 0);
});

test('locking the keychain blocks replacement and reading until it is available again', (t) => {
  const { safe, store } = vaultFixture(t);
  const first = store.write(owner, '', rows);
  safe.isEncryptionAvailable = () => false;
  assert.throws(() => store.write(owner, first.revision, []), /locked/);
  assert.throws(() => store.read(owner), /locked/);
  safe.isEncryptionAvailable = () => true;
  assert.equal(store.read(owner).revision, first.revision);
});

test('damaged ciphertext is never replaced even by a fresh writer', (t) => {
  const { store, files } = vaultFixture(t);
  store.write(owner, '', rows);
  const file = files()[0];
  const bytes = fs.readFileSync(file);
  bytes[bytes.length - 1] ^= 1;
  fs.writeFileSync(file, bytes);
  assert.throws(() => store.read(owner));
  assert.throws(() => store.write(owner, '', []));
  assert.ok(fs.readFileSync(file).equals(bytes));
});

test('renaming a file cannot move a login across accounts or profiles', (t) => {
  const { store, files } = vaultFixture(t);
  store.write(owner, '', rows);
  const [original] = files();
  for (const other of [
    { ...owner, partition: randomUUID() },
    { ...owner, account: randomUUID() },
  ]) {
    assert.equal(store.read(other).rows.length, 0);
    store.write(other, '', []);
    const copy = files().find((f) => f !== original)!;
    fs.copyFileSync(original, copy);
    assert.throws(() => store.read(other), /storage/);
    fs.unlinkSync(copy);
  }
});

test('stale edits cannot resurrect a deleted login', (t) => {
  const { store } = vaultFixture(t);
  const first = store.write(owner, '', rows);
  store.write(owner, first.revision, []);
  assert.throws(() => store.write(owner, first.revision, rows), /stale/);
  assert.equal(store.read(owner).rows.length, 0);
});
