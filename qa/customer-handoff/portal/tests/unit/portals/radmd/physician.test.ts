/** Test the fixture physician directory through its public search surface. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPhysicians, physicianOf } from '../../../../src/portals/radmd/physician.ts';

test('empty searches do not expose the entire directory', () => {
  assert.deepEqual(findPhysicians({}), []);
});
test('NPI search returns the matching ordering physician', () => {
  assert.equal(findPhysicians({ PhysicianNpiTextBox: '1376589085' })[0].name, 'Charles Smith, MD');
});
test('all populated search fields must match', () => {
  assert.deepEqual(findPhysicians({ PhysicianNpiTextBox: '1376589085', PhysicianLastNameTextBox: 'Castillo' }), []);
});
test('a facility cannot be selected as an ordering physician', () => {
  assert.equal(physicianOf('1417975483'), undefined);
});
