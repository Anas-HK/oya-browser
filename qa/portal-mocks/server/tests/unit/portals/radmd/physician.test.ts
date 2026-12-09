/** Test the fixture physician directory through its public search surface. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPhysicians, physicianOf } from '../../../../src/portals/radmd/physician.ts';

test('empty searches do not expose the entire directory', () => {
  assert.deepEqual(findPhysicians({}), []);
});
test('NPI search returns the matching ordering physician', () => {
  assert.equal(findPhysicians({ PhysicianNpiTextBox: '9999999901' })[0]?.name, 'Joe Smith, MD');
});
test('all populated search fields must match', () => {
  assert.deepEqual(findPhysicians({ PhysicianNpiTextBox: '9999999901', PhysicianLastNameTextBox: 'Outofnetwork' }), []);
});
test('a facility cannot be selected as an ordering physician', () => {
  assert.equal(physicianOf('9999999902'), undefined);
});
