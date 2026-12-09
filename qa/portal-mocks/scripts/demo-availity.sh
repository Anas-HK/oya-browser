#!/usr/bin/env bash
# Customer demo: the agent files an Availity request in the Oya desktop app while you show Take control.
#
#   ./scripts/demo-availity.sh          run the prompt (the agent, with the LLM)
#   ./scripts/demo-availity.sh replay   replay the saved playbook (faster, no LLM)
#
# Needs Docker, Node 22.18+, OYA_API_KEY in client/.env, and the Oya desktop app open.
set -eu
cd "$(dirname "$0")/.."

mode=${1:-prompt}
case "$mode" in prompt | replay) ;; *) echo "Usage: $0 [prompt|replay]" >&2; exit 2 ;; esac

docker info >/dev/null 2>&1 || { echo "Start Docker Desktop, then run this again." >&2; exit 1; }
grep -q '^OYA_API_KEY=.' client/.env 2>/dev/null || { echo "Put OYA_API_KEY in client/.env first." >&2; exit 1; }
pgrep -q "Oya Browser" || { echo "Open the Oya desktop app first." >&2; exit 1; }
[ -d node_modules ] || npm install --silent
curl -sf -o /dev/null http://localhost:4400/ || { echo "Starting the portals..."; npm start --silent; }

cat <<'EOF'

  Availity demo in the Oya desktop app
  1. The agent signs in and fills the request; the page is watch-only.
  2. Click "Take control" in the toolbar, change something, show it's yours.
  3. Click "Release" (or "Resume") and the agent carries on.
  4. It submits: http://localhost:4400/mock/requests

EOF

OYA_DESKTOP=1 npm run --silent "$mode" availity
