/** Read the host quota at module load with only the test's own environment settings. */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { restoreEnv } from '../support/data-dir.ts';

for (const [value, expected] of [
  [undefined, 5],
  ['17', 17],
  ['0', 0],
  ['false', 0],
  ['bad', 5],
  ['-1', 5],
] as const) {
  it('reads the project browser quota for ' + String(value), async () => {
    const key = 'OYA_QUOTA_MAX_BROWSERS';
    const prior = process.env[key];
    try {
      restoreEnv(key, value);
      const { BROWSER_QUOTA } = await import('../../../src/platform/quota.ts?case=' + String(value));
      assert.equal(BROWSER_QUOTA, expected);
    } finally {
      restoreEnv(key, prior);
    }
  });
}
