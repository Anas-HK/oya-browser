#!/usr/bin/env bash
# The Availity prior-auth demo in one command.
#
# Starts the local stack, launches a fresh Oya browser container for this demo,
# opens Availity in its tab and shows it to you over VNC. You sign in there; the
# agent then runs in that same tab.
#
#   qa/availity-preauth/run.sh                                         # recording pass (LLM)
#   qa/availity-preauth/run.sh --playbook PA-001-recording --runs 10   # replay pass
#
# Any arguments go straight to run-batch.mjs; with none it records.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
SERVER=http://localhost:3100
NAME=oya-availity-demo
VNC=5910
IMAGE="${OYA_BROWSER_IMAGE:-ghcr.io/oya-browser/oya-browser:latest}"
ARGS=("$@"); [ ${#ARGS[@]} -eq 0 ] && ARGS=(--record)

# The case names a real patient, so it lives only on this machine (gitignored).
if [ ! -f "$HERE/cases.json" ]; then
  cp "$HERE/cases.example.json" "$HERE/cases.json"
  echo "Fill in $HERE/cases.json (every FILL_ME), then run this again."; exit 1
fi

echo "==> Starting the server"
# The root .env can point at the shared Supabase that prod uses. A demo must never
# start a server on it, so anything but a local database is refused.
DB_HOST="$(grep -E '^DATABASE_URL=' "$ROOT/.env" 2>/dev/null | sed -E 's#.*@([^/:]+).*#\1#')"
case "$DB_HOST" in
  ""|127.0.0.1|localhost|host.docker.internal|*localdb*) ;;
  *) echo "Refusing: $ROOT/.env points DATABASE_URL at $DB_HOST, not a local database."; exit 1 ;;
esac
# --no-recreate: a server that is already up keeps the config it was started with.
docker compose -f "$ROOT/docker-compose.yml" up -d --no-recreate server
for _ in $(seq 60); do curl -sf -o /dev/null "$SERVER/api/health" && break; sleep 1; done
curl -sf -o /dev/null "$SERVER/api/health" || { echo "Server is not healthy; see: docker logs oya-browser-server-1"; exit 1; }

KEY="$(docker exec oya-browser-server-1 printenv API_KEYS | cut -d, -f1)"
[ -n "$KEY" ] || { echo "The server has no API_KEYS set (root .env)."; exit 1; }

api() { curl -sf -H "Authorization: Bearer $KEY" -H 'content-type: application/json' "$@"; }
cmd() { local params="${2:-}"; [ -n "$params" ] || params='{}'; api -X POST -d "{\"action\":\"$1\",\"params\":$params}" "$SERVER/api/browsers/$ID/command"; }

echo "==> Launching a new browser ($NAME)"
docker rm -f "$NAME" >/dev/null 2>&1 || true
STARTED="$(date -u +%Y-%m-%dT%H:%M:%S)"
docker run -d --name "$NAME" --platform linux/amd64 --network oya-browser_default --shm-size 2gb \
  -e OYA_SERVER_URL=ws://server:3100/ws -e OYA_API_KEY="$KEY" -e OYA_AUTO_CONNECT=true \
  -e OYA_BROWSER_NAME="Availity demo" -e VNC_ENABLED=true -e VNC_PORT=5900 \
  -p "127.0.0.1:$VNC:5900" "$IMAGE" >/dev/null

# The newest "Availity demo" that connected after this launch is ours.
ID=""
for _ in $(seq 120); do
  ID="$(api "$SERVER/api/browsers" | node -e '
    const s = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const b = s.filter((x) => x.name === "Availity demo" && x.connectedAt >= process.argv[1]).at(-1);
    process.stdout.write(b ? b.id : "");' "$STARTED")" || true
  [ -n "$ID" ] && break
  sleep 1
done
[ -n "$ID" ] || { echo "The browser never connected; see: docker logs $NAME"; exit 1; }
echo "    browser $ID"

echo "==> Opening Availity"
cmd navigate '{"url":"https://essentials.availity.com/"}' >/dev/null
open "vnc://127.0.0.1:$VNC" 2>/dev/null || echo "    Open vnc://127.0.0.1:$VNC to see the browser."
echo "==> Sign in to Availity in that window (MFA too). Waiting for the home page..."
# Signed in = the tab has left Availity's login app (availity-fr-ui, which also hosts MFA).
until cmd list_tabs 2>/dev/null | node -e '
  const t = JSON.parse(require("fs").readFileSync(0, "utf8")).data.tabs.find((x) => x.active);
  process.exit(t && /availity\.com/.test(t.url) && !/availity-fr-ui|login/i.test(t.url) ? 0 : 1);'; do
  sleep 2
done
sleep 3 # let the home page settle before the agent reads it

echo "==> Running the demo in that tab"
cd "$HERE"
OYA_API_KEY="$KEY" OYA_SERVER="$SERVER" BROWSER_ID="$ID" node run-batch.mjs cases.json "${ARGS[@]}"
echo "Browser left running for review. Stop it with: docker rm -f $NAME"
