#!/usr/bin/env bash
# Browser Use cloud: a session from their API, benchmarked over its CDP URL (speed + detection only).
# Usage: BROWSER_USE_API_KEY=... ./run-bu.sh <label> [--only perf|detect]
set -euo pipefail
label=$1; shift
api=https://api.browser-use.com/api/v2
session=$(curl -sf -X POST "$api/browsers" -H "X-Browser-Use-API-Key: $BROWSER_USE_API_KEY" -H 'content-type: application/json' -d '{}')
id=$(echo "$session" | python3 -c 'import sys,json;print(json.load(sys.stdin)["id"])')
cdp=$(echo "$session" | python3 -c 'import sys,json;print(json.load(sys.stdin)["cdpUrl"])')
stop() { curl -sf -X PATCH "$api/browsers/$id" -H "X-Browser-Use-API-Key: $BROWSER_USE_API_KEY" -H 'content-type: application/json' -d '{"action":"stop"}' >/dev/null || true; }
trap stop EXIT
case "$cdp" in ws*) ws=$cdp ;; *) ws=$(curl -sf "${cdp%/}/json/version" | python3 -c 'import sys,json;print(json.load(sys.stdin)["webSocketDebuggerUrl"])') ;; esac
node bench.mjs --label "$label" --ws "$ws" "$@"
