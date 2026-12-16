/**
 * Replaces a file whole, so a save that stops part-way never costs the last good
 * copy. config.json holds the sealed sign-in key and every profile's bookmarks
 * and history, and it is saved on every page visit. Written in place, a full
 * disk, a crash or a forced restart mid-write left it cut short: the next launch
 * could not read it, started from the defaults, and its first save wrote them
 * over what was left. The new text goes to a fresh owner-only file beside the
 * target and is renamed over it, the way the SDK saves `oya login`'s key
 * (packages/sdk/src/cli-config.ts): the rename either happens or it does not.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PRIVATE_FILE_MODE } from './constants.ts';

/**
 * Writes `text` to `file` whole and owner-only, or throws and leaves `file` as it
 * was. Once the temporary file is made, it is removed whatever goes wrong, so a
 * failed save leaves nothing behind; a name that could not be taken is never
 * removed, because that file is not this save's.
 */
export function replaceFile(file: string, text: string): void {
  const temp = siblingTemp(file);
  fillAndSwap(openNew(temp), temp, file, text);
}

/** Writes `text` into the open temporary file and renames it over `file`; on any failure removes it and throws. */
function fillAndSwap(fd: number, temp: string, file: string, text: string): void {
  try {
    writeAndClose(fd, text);
    fs.renameSync(temp, file);
  } catch (error) {
    removeQuietly(temp);
    throw error;
  }
}

/**
 * A path beside `file`, unique to this call: two saves never share one, and a
 * crashed save's leftover is never reopened. Beside it, so the rename stays on
 * one volume, and built with `path`, so Windows paths work.
 */
function siblingTemp(file: string): string {
  return path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}-${randomUUID()}.tmp`);
}

/**
 * Creates `temp` new and owner-only, refusing one that already exists or is a
 * symlink where the platform can tell, and returns it open for writing.
 */
function openNew(temp: string): number {
  const { O_WRONLY, O_CREAT, O_EXCL, O_NOFOLLOW = 0 } = fs.constants;
  return fs.openSync(temp, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, PRIVATE_FILE_MODE);
}

/** Writes `text` into the open file and closes it, even when the write fails. */
function writeAndClose(fd: number, text: string): void {
  try {
    fs.writeFileSync(fd, text);
  } finally {
    fs.closeSync(fd);
  }
}

/** Deletes `temp` if it is there: a temporary file that was never made is not an error. */
function removeQuietly(temp: string): void {
  try {
    fs.unlinkSync(temp);
  } catch {}
}
