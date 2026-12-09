/** Carelon's documents step: what it keeps of an upload. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { uploadedFile } from '../../../../src/portals/carelon/orders.ts';

/** A browser's multipart body for the documents form, with `contents` as the chosen file. */
function form(filename: string, contents: string): string {
  const boundary = '----mock';
  return [
    `--${boundary}`,
    `Content-Disposition: form-data; name="clinicals"; filename="${filename}"`,
    'Content-Type: application/pdf',
    '',
    contents,
    `--${boundary}`,
    'Content-Disposition: form-data; name="upload"',
    '',
    'Upload and continue',
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

test('an upload is kept by its name and the size of its contents', () => {
  assert.deepEqual(uploadedFile(form('clinical-notes.pdf', '%PDF-1.4 notes')), {
    name: 'clinical-notes.pdf',
    bytes: 14,
  });
});

test('skipping the step keeps no attachment', () => {
  const skipped = ['------mock', 'Content-Disposition: form-data; name="skip"', '', 'Skip', '------mock--', ''].join(
    '\r\n',
  );
  assert.equal(uploadedFile(skipped), null);
});

test('a file input left empty keeps no attachment', () => {
  assert.equal(uploadedFile(form('', '')), null);
});
