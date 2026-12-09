/** Typed portal implementation; fixture behavior remains local. */
import { DATE_PART_WIDTH } from '../../core/constants.ts';
import type { Fields, Member, PatientSelection } from '../../types/index.ts';
/** Validate the observed RadMD patient fields against the local fixture world. */
import { MEMBERS } from '../../fixtures/index.ts';
import { HEALTH_PLANS } from './plans.ts';

/** Reject impossible dates rather than silently normalizing them into another month. */
function dobOf(fields: Fields) {
  const parts = ['PatientDobYearTextBox', 'PatientDobMonthTextBox', 'PatientDobDayTextBox'].map((key) =>
    String(fields[key] || '').trim(),
  );
  if (!/^\d{4}-\d{1,2}-\d{1,2}$/.test(parts.join('-'))) return null;
  const [year, month, day] = parts.map(Number);
  const date = new Date(
    `${parts[0]}-${parts[1].padStart(DATE_PART_WIDTH, '0')}-${parts[2].padStart(DATE_PART_WIDTH, '0')}T00:00:00Z`,
  );
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() !== year || date.getUTCDate() !== day) return null;
  return `${String(month).padStart(DATE_PART_WIDTH, '0')}/${String(day).padStart(DATE_PART_WIDTH, '0')}/${year}`;
}

/** Match the optional identifier and the required name prefixes and date of birth. */
function matches(member: Member, fields: Fields, dob: string | null, plan: string) {
  const first = String(fields.PatientFirstNameTextBox || '')
    .trim()
    .toLowerCase();
  const last = String(fields.PatientLastNameTextBox || '')
    .trim()
    .toLowerCase();
  const id = String(fields.PatientIdTextBox || '').trim();
  return (
    first &&
    last &&
    member.first.toLowerCase().startsWith(first) &&
    member.last.toLowerCase().startsWith(last) &&
    member.dob === dob &&
    member.plan === plan &&
    (!id || member.id.toLowerCase() === id.toLowerCase())
  );
}

/** Return a selected fixture member or an actionable validation failure. */
export function patientSelection(fields: Fields): PatientSelection | { error: string } {
  const dob = dobOf(fields);
  const plan = HEALTH_PLANS.find((item) => item.value === fields.HealthPlanDropDownList && item.value !== '00');
  if (!dob) return { error: 'Enter a valid Date of Birth using month, day and four-digit year.' };
  if (!plan) return { error: 'Select a Health Plan.' };
  const member = MEMBERS.find((item) => matches(item, fields, dob, plan.text));
  if (!member) return { error: 'No matching mock patient. Check the name, date of birth, health plan and Member ID.' };
  return { member, plan: plan.text };
}
