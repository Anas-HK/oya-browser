/** Isolated file and OS keychain seams for local login flows. */
import type { TestContext } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { LoginStore } from '../../../src/main/personal-logins/index.ts';
/** Substitute opaque one-use key references for platform key storage. */
export function vaultFixture(t: TestContext) {
  const keys = new Map<string, string>();
  const safe = {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => {
      const token = randomUUID();
      keys.set(token, value);
      return Buffer.from(token);
    },
    decryptString: (token: Buffer) => keys.get(token.toString()) ?? '',
  };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oya-vault-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = () =>
    fs
      .readdirSync(root, { recursive: true })
      .map((f) => path.join(root, String(f)))
      .filter((f) => fs.statSync(f).isFile());
  return { root, safe, files, store: new LoginStore(root, safe) };
}
