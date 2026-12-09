#!/usr/bin/env bash
# Records one flow per site, replays each recording, and leaves the numbers in
# results/. Record and replay are the same flow twice: what the recorder failed
# to capture shows up as a replay that stops early or aims at nothing.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
BATCH="$ROOT/qa/availity-preauth/run-batch.mjs"
# Which sites to run; a subset re-runs just the ones that need another look.
CASES_FILE="${CASES_FILE:-$CASES_FILE}"
RESULTS="${RESULTS:-$HERE/results}"
# Which flow to walk; the edge-case cases come with a prompt of their own.
FLOW="${FLOW:-$HERE/flow.md}"
mkdir -p "$RESULTS"

for site in $(python3 -c "import json;print(' '.join(c['id'] for c in json.load(open('$CASES_FILE'))))"); do
  python3 -c "
import json
cases=json.load(open('$CASES_FILE'))
json.dump([c for c in cases if c['id']=='$site'], open('$RESULTS/$site-case.json','w'))"
  # Blank between legs: a leg that ended on a challenge page used to hand that page
  # to the next one, whose first checkpoint then parked on somebody else's CAPTCHA.
  curl -s -o /dev/null -m 15 -X POST "${OYA_SERVER:-http://localhost:3100}/api/browsers/$BROWSER_ID/command" \
    -H "content-type: application/json" -H "authorization: Bearer $OYA_API_KEY" \
    -d '{"action":"navigate","params":{"url":"about:blank"}}'
  echo "=== $site: recording"
  RECORD_TIMEOUT_MS="${RECORD_TIMEOUT_MS:-420000}" node "$BATCH" "$RESULTS/$site-case.json" --record \
    --prompt "$FLOW" --out "$RESULTS/$site-record.json" 2>&1 | tail -3
  # A recording that never saved has nothing to replay; saying so beats a 404.
  if ! python3 -c "
import json,sys
row = json.load(open('$RESULTS/$site-record.json'))['rows'][0]
sys.exit(0 if row.get('saved') else 1)" 2>/dev/null; then
    echo "=== $site: no recording saved, skipping replay"
    continue
  fi

  echo "=== $site: replaying"
  # Healing off: a shortfall must name the step that broke, not be finished by the agent.
  node "$BATCH" "$RESULTS/$site-case.json" --playbook "$site-recording" --runs 1 --no-heal \
    --prompt "$FLOW" --out "$RESULTS/$site-replay.json" 2>&1 | tail -3
done
echo "MATRIX DONE"
