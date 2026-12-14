/** The person's downloads: where the list is kept, how much of it, and how often progress is told. */

/** The list's file in the user-data folder. */
export const DOWNLOADS_FILE = 'downloads.json';
/** The newest downloads kept in the list; older ones drop off (the files stay on disk). */
export const DOWNLOADS_KEPT = 200;
/** At most one save and one shell update per this many milliseconds while bytes arrive. */
export const PROGRESS_INTERVAL_MS = 500;
/** The highest " (n)" tried for a free file name before giving up. */
export const NAME_ATTEMPTS = 1000;
/**
 * Extensions of files that can run or install something: an agent saving one is asked about every time, never
 * by a remembered Allow, since an agent can make a page download any bytes under any name.
 */
export const RUNNABLE_FILE =
  /\.(app|command|tool|terminal|workflow|scpt|dmg|pkg|mpkg|sh|zsh|bash|exe|msi|msix|bat|cmd|com|ps1|scr|vbs|js|jse|wsf|hta|lnk|jar|appimage|deb|rpm|run)$/i;
