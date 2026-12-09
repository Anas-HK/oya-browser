/** Test patient matching and failure paths through the RadMD form validator. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { patientSelection } from '../../../../src/portals/radmd/patient.ts';
import type { Fields } from '../../../../src/types/index.ts';

/** Only synthetic values from the existing QA fixture world are used. */
const fields = {
  PatientLastNameTextBox: 'Kiswani',
  PatientFirstNameTextBox: 'Alia',
  PatientDobMonthTextBox: '07',
  PatientDobDayTextBox: '02',
  PatientDobYearTextBox: '1962',
  HealthPlanDropDownList: '3',
  PatientIdTextBox: 'BSC1234567',
};

/** The member these fields select; fails the test if they are rejected. */
function selectedId(values: Fields): string {
  const result = patientSelection(values);
  assert.ok(!('error' in result), 'error' in result ? result.error : '');
  return result.member.id;
}

/** Why these fields are rejected; fails the test if they select someone. */
function rejection(values: Fields): string {
  const result = patientSelection(values);
  assert.ok('error' in result, 'expected the fields to be rejected');
  return result.error;
}

test('matching patient fields select the local member', () => {
  assert.equal(selectedId(fields), 'BSC1234567');
});
test('Member ID is optional when name and birth date identify the member', () => {
  assert.equal(selectedId({ ...fields, PatientIdTextBox: '' }), 'BSC1234567');
});
test('an impossible date is rejected before lookup', () => {
  assert.match(
    rejection({ ...fields, PatientDobMonthTextBox: '02', PatientDobDayTextBox: '31' }),
    /valid Date of Birth/,
  );
});
test('the health plan must be selected', () => {
  assert.match(rejection({ ...fields, HealthPlanDropDownList: '00' }), /Select a Health Plan/);
});
test('the member must belong to the selected plan', () => {
  assert.match(rejection({ ...fields, HealthPlanDropDownList: '170' }), /No matching/);
});
test('a mismatched identifier does not silently select someone else', () => {
  assert.match(rejection({ ...fields, PatientIdTextBox: 'NOT-A-MEMBER' }), /No matching/);
});
