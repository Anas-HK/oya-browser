#!/usr/bin/env bash
# Run one Oya browser image on this host and benchmark it over its CDP front door.
# Usage: ./run-ab.sh <label> <image> <old|native> [--only perf|detect]
set -euo pipefail
label=$1 image=$2 kind=$3; shift 3
name=oya-$label port=9222 token=$(openssl rand -hex 24)
docker rm -f "$name" >/dev/null 2>&1 || true
finish() { mkdir -p "results/$label"; docker logs "$name" > "results/$label/container.log" 2>&1 || true; docker rm -f "$name" >/dev/null 2>&1 || true; }
trap finish EXIT
common=(-e OYA_AUTO_CONNECT=false -e OYA_API_KEY= -e OYA_SERVER_URL= -e OYA_USER_DATA_DIR=/tmp/oya-data)
if [ "$kind" = old ]; then
  docker run -d --name "$name" --network host --shm-size=2g "${common[@]}" -e OYA_REMOTE_DEBUGGING_PORT=$port "$image" >/dev/null
else
  docker run -d --name "$name" --network host --shm-size=2g "${common[@]}" -e OYA_NATIVE_CDP_PORT=$port -e OYA_NATIVE_CDP_TOKEN="$token" "$image" >/dev/null
fi
auth=(); [ "$kind" = old ] || auth=(-H "Authorization: Bearer $token")
for _ in $(seq 1 90); do curl -sf "${auth[@]}" "http://127.0.0.1:$port/json/version" >/dev/null && break; sleep 1; done
if [ "$kind" = old ]; then
  ws=$(curl -sf "http://127.0.0.1:$port/json/version" | python3 -c 'import sys,json;print(json.load(sys.stdin)["webSocketDebuggerUrl"])')
  node bench.mjs --label "$label" --ws "$ws" --container "$name" "$@"
else
  node bench.mjs --label "$label" --ws "ws://127.0.0.1:$port/devtools/browser" --token "$token" --container "$name" "$@"
fi
