/** RadMD patient step: validates the captured fields against the fixture members. */
import { DATE_PART_WIDTH } from '../../core/constants.ts';
import { pick } from '../../core/index.ts';
import type { Fields, Member, PatientSelection } from '../../types/index.ts';
import { MEMBERS } from '../../fixtures/index.ts';
import { HEALTH_PLANS } from './health-plans.ts';

/** Reject impossible dates rather than silently normalizing them into another month. */
function dobOf(fields: Fields) {
  const {
    PatientDobYearTextBox: y,
    PatientDobMonthTextBox: m,
    PatientDobDayTextBox: d,
  } = pick(fields, 'PatientDobYearTextBox', 'PatientDobMonthTextBox', 'PatientDobDayTextBox');
  if (!/^\d{4}-\d{1,2}-\d{1,2}$/.test(`${y.trim()}-${m.trim()}-${d.trim()}`)) return null;
  const [year, month, day] = [y, m, d].map(Number);
  const date = new Date(
    `${y.trim()}-${m.trim().padStart(DATE_PART_WIDTH, '0')}-${d.trim().padStart(DATE_PART_WIDTH, '0')}T00:00:00Z`,
  );
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() !== year || date.getUTCDate() !== day) return null;
  return `${String(month).padStart(DATE_PART_WIDTH, '0')}/${String(day).padStart(DATE_PART_WIDTH, '0')}/${year}`;
}

/** Match the optional identifier and the required name prefixes and date of birth. */
function matches(member: Member, fields: Fields, dob: string | null, plan: string) {
  const first = (fields.PatientFirstNameTextBox || '').trim().toLowerCase();
  const last = (fields.PatientLastNameTextBox || '').trim().toLowerCase();
  const id = (fields.PatientIdTextBox || '').trim();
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
