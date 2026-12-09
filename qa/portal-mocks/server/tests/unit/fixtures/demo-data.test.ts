/** Anonymized demo inputs must resolve to the same fixture world shipped in Docker. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PORTALS } from '../../../../client/cases.ts';
import { MEMBERS, ORGS, PROVIDERS } from '../../../src/fixtures/index.ts';

for (const [name, portal] of Object.entries(PORTALS)) {
  test(`${name} demo selects an exact anonymized fixture member`, () => {
    const data = portal.data;
    const member = MEMBERS.find((entry) => entry.id === data.member_id);
    assert.ok(member);
    assert.deepEqual(
      [member.first, member.last, member.dob, member.plan],
      [data.patient_first, data.patient_last, data.patient_dob, data.payer],
    );
  });
  test(`${name} demo has an available organization and distinct synthetic provider and facility`, () => {
    const data = portal.data;
    assert.ok(ORGS.includes(data.organization));
    assert.notEqual(data.provider_npi, data.facility_npi);
    assert.ok(
      PROVIDERS.some(
        (entry) => entry.npi === data.provider_npi && entry.name === data.provider_name && entry.kind === 'provider',
      ),
    );
    assert.ok(
      PROVIDERS.some(
        (entry) => entry.npi === data.facility_npi && entry.name === data.facility_name && entry.kind === 'facility',
      ),
    );
  });
}

test('uploaded clinical notes use the same anonymized Carelon member', () => {
  const pdf = readFileSync(new URL('../../../../client/files/clinical-notes.pdf', import.meta.url), 'utf8');
  const data = PORTALS.carelon.data;
  assert.ok(pdf.includes(`${data.patient_first} ${data.patient_last}`));
  assert.ok(pdf.includes(data.member_id));
  assert.ok(pdf.includes('synthetic test data only'));
});
