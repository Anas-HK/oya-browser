/**
 * Where a download is saved: the person's Downloads folder, under the name the
 * site suggested, made free with " (2)", " (3)"… so nothing is overwritten. The
 * name is claimed by creating the file, so two downloads never get the same one.
 * A download an agent starts is staged in the temp folder until the person allows it.
 */
import { closeSync, copyFileSync, existsSync, openSync, renameSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename, extname, join } from 'node:path';
import { NAME_ATTEMPTS } from './constants.ts';

/** Characters that reorder text or are invisible: stripped, or "AuthKey\u202e8p.exe" could pass for a .p8 file. */
const HIDDEN_CHARACTERS = /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

/**
 * A site's suggested name, kept to the plain file name it is saved under: no folders, no hidden characters, no
 * trailing dots or spaces (Windows drops those, which would make "x.exe." an .exe), never empty. Whatever checks a
 * name or shows it to the person uses this, so what they approve is the file that is written.
 */
export function plainName(suggested: string): string {
  // \s covers tabs and Unicode spaces too, so no mix of them and dots can survive at the end.
  const name = basename(suggested.replace(HIDDEN_CHARACTERS, '').replace(/[\\\\/]/g, '_')).replace(/[.\s]+$/, '');
  return name.trim() || 'download';
}

/** The `n`th name tried for `name`: itself, then "stem (2).ext", "stem (3).ext"… */
function nthName(name: string, n: number): string {
  const ext = extname(name);
  return n === 1 ? name : `${name.slice(0, name.length - ext.length)} (${n})${ext}`;
}

/** Creates `path` when nothing is there; false when something is. */
function claim(path: string): boolean {
  try {
    return (closeSync(openSync(path, 'wx')), true);
  } catch {
    return false;
  }
}

/** Claims and answers a free path for `suggested` in `folder`. */
export function claimPath(folder: string, suggested: string): string {
  const name = plainName(suggested);
  for (let n = 1; n <= NAME_ATTEMPTS; n++)
    if (claim(join(folder, nthName(name, n)))) return join(folder, nthName(name, n));
  throw Error('No free file name for this download');
}

/** Whether a saved download's file is still there. */
export const fileExists = (path: string): boolean => existsSync(path);

/** A fresh path in `folder` to stage a download at while the person decides; nothing is created yet. */
export const stagingPath = (folder: string): string => join(folder, `oya-download-${randomUUID()}`);

/** Removes `paths`; one already gone is fine. */
export function removeFiles(...paths: string[]): void {
  for (const path of paths) rmSync(path, { force: true });
}

/** Moves `from` onto `to`, copying when they are on different volumes; false when it could not. */
function moveFile(from: string, to: string): boolean {
  try {
    renameSync(from, to);
    return true;
  } catch {
    return copyThenRemove(from, to);
  }
}

/** The move across volumes: copy, then remove the original; false when the copy failed. */
function copyThenRemove(from: string, to: string): boolean {
  try {
    copyFileSync(from, to);
  } catch {
    return false;
  }
  return (removeFiles(from), true);
}

/**
 * A staged download that the person allowed has ended with `state`: a finished one moves from `staged` to its
 * claimed `path`. A failed one leaves no file behind, so nothing sits half-written in Downloads. A finished file
 * that cannot be moved stays staged rather than being deleted: it may be one that can be downloaded only once.
 * Answers how it ended: that unmoved file counts as interrupted.
 */
export function settleStaged(staged: string, path: string, state: string): string {
  if (state === 'completed' && moveFile(staged, path)) return state;
  if (state === 'completed') return (removeFiles(path), 'interrupted');
  removeFiles(staged, path);
  return state;
}
