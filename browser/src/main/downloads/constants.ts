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
 * Extensions of files that can run, install or open something on their own, or carry such a file: an agent saving
 * one is asked about every time, never by a remembered Allow, since an agent can make a page download any bytes
 * under any name. Archives and disk images are here because they hold apps; HTML and location files open pages.
 */
export const RUNNABLE_FILE = new RegExp(
  '\\.(' +
    // macOS apps, installers, scripts, profiles and location files
    'app|command|tool|terminal|workflow|action|scpt|applescript|dmg|iso|img|sparseimage|pkg|mpkg|mobileconfig|' +
    'webloc|inetloc|fileloc|' +
    // Windows programs, installers, scripts, shortcuts and settings
    'exe|msi|msix|msp|appx|appxbundle|bat|cmd|com|pif|scr|cpl|ps1|psm1|psd1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|url|' +
    'scf|reg|inf|chm|application|appref-ms|gadget|vhd|vhdx|' +
    // Linux and cross-platform programs, scripts and extensions
    'sh|zsh|bash|csh|ksh|fish|run|bin|appimage|deb|rpm|desktop|jar|py|pyw|pl|rb|php|apk|xpi|crx|' +
    // Pages that open in a browser, and office files with macros
    'html?|xhtml|shtml|svg|mht|mhtml|docm|xlsm|pptm|xlam|xll|iqy|slk|' +
    // Archives, which can carry any of the above
    'zip|7z|rar|tar|gz|tgz|bz2|tbz2|xz|txz|zst|cab|cpio|xar' +
    ')$',
  'i',
);
