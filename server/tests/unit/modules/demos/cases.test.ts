/**
 * Unit tests for the canned demos: the date of service is in the future in the
 * portals' format, and a run's values carry the portal, its start and the notes.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEMOS, runData, serviceDate } from '../../../../src/modules/demos/cases.ts';

/** 2026-12-08, noon UTC. */
const NOW = Date.UTC(2026, 11, 8, 12);

describe('demo cases', () => {
  it('puts the date of service 30 days ahead, as MM/DD/YYYY', () => {
    assert.equal(serviceDate(NOW), '01/07/2027');
  });

  it('fills every placeholder each demo’s prompt names', () => {
    for (const [id, demo] of Object.entries(DEMOS)) {
      const values = runData(demo, NOW);
      const names = [...demo.prompt.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
      for (const name of names) assert.ok(Object.hasOwn(values, name), `${id} lacks ${name}`);
    }
  });

  it('gives a live-site demo no portal request', () => {
    assert.deepEqual(runData(DEMOS.zillow, NOW), { start: 'https://www.zillow.com/' });
  });

  it('carries the clinical notes as a file the agent can upload', () => {
    const notes = runData(DEMOS.carelon, NOW).clinical_notes;
    assert.equal(notes.file, 'clinical-notes.pdf');
    assert.equal(notes.type, 'application/pdf');
    assert.ok(Buffer.from(notes.b64, 'base64').subarray(0, 4).toString() === '%PDF');
  });
});
