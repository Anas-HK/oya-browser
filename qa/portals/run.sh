#!/usr/bin/env bash
# Records each portal's pre-auth flow to the review screen, then replays the
# recording with no model in the loop and times it against the two-minute promise.
#
#   OYA_API_KEY=... BROWSER_ID=... ./qa/portals/run.sh            # all three
#   CASES_FILE=qa/portals/one.json ./qa/portals/run.sh            # just one
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
export CASES_FILE="${CASES_FILE:-$HERE/cases.json}"
export RESULTS="${RESULTS:-$HERE/results}"
export FLOW="${FLOW:-$HERE/flow-preauth.md}"
# The recording pass reads every page and decides, on a portal that checks each
# field with its own server; it is allowed a quarter of an hour.
export RECORD_TIMEOUT_MS="${RECORD_TIMEOUT_MS:-900000}"
exec "$ROOT/qa/recorder-matrix/run-matrix.sh"
