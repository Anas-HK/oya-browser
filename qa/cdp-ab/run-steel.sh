#!/usr/bin/env bash
# Self-hosted Steel (open-source steel-browser-api) on this host, same IP as the Oya legs.
# Usage: ./run-steel.sh <label> [--only perf|detect]
set -euo pipefail
label=$1; shift
name=steel-$label
docker rm -f "$name" >/dev/null 2>&1 || true
finish() { mkdir -p "results/$label"; docker logs "$name" > "results/$label/container.log" 2>&1 || true; docker rm -f "$name" >/dev/null 2>&1 || true; }
trap finish EXIT
docker run -d --name "$name" --network host --shm-size=2g ghcr.io/steel-dev/steel-browser-api:latest >/dev/null
for _ in $(seq 1 120); do curl -sf http://127.0.0.1:3000/v1/sessions >/dev/null && break; sleep 1; done
curl -sf -X POST -H 'content-type: application/json' -d '{}' http://127.0.0.1:3000/v1/sessions >/dev/null
node bench.mjs --label "$label" --ws ws://127.0.0.1:3000/ --container "$name" "$@"
