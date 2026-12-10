#!/usr/bin/env bash
# Prints changed=true or changed=false: whether the desktop app differs between
# the release people run (the live update feed's version) and this tag. A server-only release has nothing
# new to build, sign and notarize, and waiting for a macOS runner used to hold
# its deploy back; the image build carries the previous installers forward.
#
# Every release bumps the version line in browser/package.json and its lockfile,
# so that line alone is not a change; nor is a test, which is never packaged. Anything this cannot work out answers
# true: an unneeded desktop build is slow, a skipped one ships stale apps.
set -uo pipefail
tag=${1:?release tag required}
# The app's sources, and the workflow that builds, signs and publishes them.
paths=(browser .github/workflows/deploy-prod.yaml)
manifests=(browser/package.json browser/package-lock.json)

# Compared with the release people actually run: the version the live update feed serves.
# The tag before this one is not enough: when CI stopped that release before it built the
# apps (1.0.341), its desktop changes counted as shipped and the next release skipped them.
feed=${DESKTOP_FEED:-https://oyabrowser.com/downloads/latest-mac.yml}
live=$(curl -fsS --max-time 20 "$feed" 2>/dev/null | sed -n 's/^version: *//p' | head -n1)
prev="v${live}"
{ [ -n "$live" ] && git rev-parse -q --verify "refs/tags/${prev}^{commit}" >/dev/null; } || { echo changed=true; exit 0; }
files=$(git diff --name-only "$prev" "$tag" -- "${paths[@]}" ":!${manifests[0]}" ":!${manifests[1]}" ":!browser/tests") || { echo changed=true; exit 0; }
# Changed manifest lines other than the version bump: a dependency or script change.
lines=$(git diff -U0 "$prev" "$tag" -- "${manifests[@]}" | grep -E '^[+-][^+-]' | grep -vE '^[+-][[:space:]]*"version": "[0-9.]+",?$' || true)
if [ -n "$files" ] || [ -n "$lines" ]; then echo changed=true; else echo changed=false; fi
