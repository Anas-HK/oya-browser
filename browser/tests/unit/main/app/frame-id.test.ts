/** Protocol ID translation must preserve wire types, array positions and user-controlled property names. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { swapId } from '../../../../src/main/app/frame-id.ts';

test('before discovery, an empty ID and an already mapped ID leave data alone', () => {
  const data = { frame: '', id: 'same' };
  assert.equal(swapId(data, '', 'known'), data);
  assert.equal(swapId(data, 'same', 'same'), data);
});
test('only exact string values change, even at the root', () => {
  assert.equal(swapId('1', '1', 'other'), 'other');
  for (const value of [1, false, null, undefined, 'prefix1']) assert.equal(swapId(value, '1', 'other'), value);
});
test('numeric object keys are translated while array positions are stable', () => {
  assert.deepEqual(swapId([{ '0': 0 }, '0'], '0', 'frame'), [{ frame: 0 }, 'frame']);
});
test('a translated key is data even if it names a prototype property', () => {
  const value = { frame: { id: 'a' } };
  const result = swapId(value, 'frame', '__proto__');
  assert.deepEqual(result, { ['__proto__']: { id: 'a' } });
  assert.equal(Object.getPrototypeOf(result), Object.prototype);
});
test('colliding destination keys preserve JSON last-key-wins order', () => {
  assert.deepEqual(swapId({ a: 1, b: 2 }, 'a', 'b'), { b: 2 });
  assert.deepEqual(swapId({ b: 2, a: 1 }, 'a', 'b'), { b: 1 });
});
