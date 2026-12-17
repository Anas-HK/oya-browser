/** Only OS-encrypted bytes ever reach disk. Unreadable vaults cannot be mistaken for empty ones. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { keychain, openVault, sealVault } from './cipher.ts';
import type { Sealer } from '../app/config-store.ts';
import { PRIVATE_FILE_MODE } from '../app/constants.ts';
import { LoginError, validRows, type Login } from './entries.ts';
import { LOGIN_DIRECTORY, LOGIN_REVISION, MAX_FILE_BYTES, VAULT_MODE } from './constants.ts';

/** Bound to both the server account and the actual Electron partition. */
export interface LoginOwner {
  /** Opaque account key from saved-accounts. */
  account: string;
  /** Active persona's storage partition. */
  partition: string;
}

/** An optimistic revision prevents one window overwriting another window's edit. */
export interface LoginSnapshot {
  /** Rotates on every successful mutation, including deletion of the final row. */
  revision: string;
  /** Never returned by the shell IPC. */
  rows: Login[];
}

/** The encrypted envelope also identifies its owner so moving files cannot transfer passwords. */
interface Vault extends LoginSnapshot, LoginOwner {
  /** Unknown formats must be preserved intact. */
  version: number;
}

/** Avoid following a symlink to an unrelated file or allocating an unbounded input buffer. */
function readBytes(file: string): Buffer | undefined {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return;
  if (!stat.isFile() || !stat.size || stat.size > MAX_FILE_BYTES) throw new LoginError('storage');
  return fs.readFileSync(file);
}

/** Create and rename in the same directory. Never unlink someone else's file on an exclusive-create failure. */
function replace(file: string, bytes: Buffer): void {
  const temporary = file + '.' + randomUUID() + '.tmp';
  const descriptor = fs.openSync(temporary, 'wx', PRIVATE_FILE_MODE);
  try {
    writeEncrypted(descriptor, bytes);
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

/** Finish the encrypted payload before publishing the replacement name. */
function writeEncrypted(descriptor: number, bytes: Buffer): void {
  try {
    fs.writeFileSync(descriptor, bytes);
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
}

/** No cached plaintext and no plaintext fallback or initialization over existing unreadable data. */
export class LoginStore {
  /** The app's private data folder. */
  private readonly folder: string;
  /** Electron supplies its system-backed encryption provider after app readiness. */
  private readonly safe: Sealer;

  /** The composition root supplies a private directory and keychain, tests supply scratch equivalents. */
  constructor(directory: string, safe: Sealer) {
    this.folder = path.join(directory, LOGIN_DIRECTORY);
    this.safe = safe;
  }

  /** No account labels, usernames or website names in the file name. */
  private file(owner: LoginOwner): string {
    const key = createHash('sha256')
      .update(JSON.stringify([owner.account, owner.partition]))
      .digest('hex');
    return path.join(this.folder, key + '.bin');
  }

  /** Only an absent file creates an empty view. A locked keychain or damaged file is an error. */
  read(owner: LoginOwner): LoginSnapshot {
    keychain(this.safe);
    const bytes = readBytes(this.file(owner));
    if (!bytes) return { revision: '', rows: [] };
    return this.decode(bytes, owner);
  }

  /** A moved file or unsupported envelope must not be replaced with an empty list. */
  private decode(bytes: Buffer, owner: LoginOwner): LoginSnapshot {
    const vault = openVault(this.safe, bytes) as Vault;
    if (vault?.version !== LOGIN_REVISION || vault.account !== owner.account || vault.partition !== owner.partition)
      throw new LoginError('storage');
    if (!validRows(vault.rows) || typeof vault.revision !== 'string' || !vault.revision)
      throw new LoginError('storage');
    return { revision: vault.revision, rows: vault.rows };
  }

  /** All writers run synchronously in this application's single main process. Reject stale edits. */
  write(owner: LoginOwner, revision: string, rows: Login[]): LoginSnapshot {
    if (this.read(owner).revision !== revision) throw new LoginError('stale');
    if (!validRows(rows)) throw new LoginError('invalid');
    const snapshot = { rows, revision: randomUUID() };
    const encrypted = sealVault(this.safe, { ...owner, ...snapshot, version: LOGIN_REVISION });
    if (!encrypted.length || encrypted.length > MAX_FILE_BYTES) throw new LoginError('limit');
    fs.mkdirSync(this.folder, { recursive: true, mode: VAULT_MODE });
    replace(this.file(owner), encrypted);
    return snapshot;
  }
}
