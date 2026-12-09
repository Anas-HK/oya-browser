/** Test patient matching and failure paths through the RadMD form validator. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { patientSelection } from '../../../../src/portals/radmd/patient.ts';

/** Only synthetic values from the existing QA fixture world are used. */
const fields = {
  PatientLastNameTextBox: 'Arai',
  PatientFirstNameTextBox: 'Kenji',
  PatientDobMonthTextBox: '07',
  PatientDobDayTextBox: '02',
  PatientDobYearTextBox: '1962',
  HealthPlanDropDownList: '3',
  PatientIdTextBox: 'BSC77310045',
};

test('matching patient fields select the local member', () => {
  assert.equal(patientSelection(fields).member.id, 'BSC77310045');
});
test('Member ID is optional when name and birth date identify the member', () => {
  assert.equal(patientSelection({ ...fields, PatientIdTextBox: '' }).member.id, 'BSC77310045');
});
test('an impossible date is rejected before lookup', () => {
  assert.match(
    patientSelection({ ...fields, PatientDobMonthTextBox: '02', PatientDobDayTextBox: '31' }).error,
    /valid Date of Birth/,
  );
});
test('the health plan must be selected', () => {
  assert.match(patientSelection({ ...fields, HealthPlanDropDownList: '00' }).error, /Select a Health Plan/);
});
test('the member must belong to the selected plan', () => {
  assert.match(patientSelection({ ...fields, HealthPlanDropDownList: '170' }).error, /No matching/);
});
test('a mismatched identifier does not silently select someone else', () => {
  assert.match(patientSelection({ ...fields, PatientIdTextBox: 'NOT-A-MEMBER' }).error, /No matching/);
});
