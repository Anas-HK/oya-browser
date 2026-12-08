/** The native Runtime mode is opt-in: only OYA_CDP_NATIVE_RUNTIME=1 turns it on. */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { nativeRuntimeMode } from '../../../../src/main/native/runtime-mode.ts';

afterEach(() => {
  delete process.env.OYA_CDP_NATIVE_RUNTIME;
});
test('the mode is off unless the variable is exactly 1', () => {
  assert.equal(nativeRuntimeMode(), false);
  for (const value of ['0', 'true', '']) {
    process.env.OYA_CDP_NATIVE_RUNTIME = value;
    assert.equal(nativeRuntimeMode(), false, value);
  }
  process.env.OYA_CDP_NATIVE_RUNTIME = '1';
  assert.equal(nativeRuntimeMode(), true);
});
