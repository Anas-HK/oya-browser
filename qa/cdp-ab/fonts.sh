#!/usr/bin/env bash
# pixelscan on the dev image, with (as shipped) and without the Mac font aliases, alternating.
set -euo pipefail
token=$(openssl rand -hex 24); empty=$(mktemp); printf '<?xml version="1.0"?>\n<fontconfig></fontconfig>\n' > "$empty"
run() {
  local label=$1 mode=$2 name=oya-fonts
  docker rm -f $name >/dev/null 2>&1 || true
  local extra=(); [ "$mode" = nomac ] && extra=(-v "$empty:/etc/fonts/local.conf:ro")
  docker run -d --name $name --network host --shm-size=2g "${extra[@]}" --entrypoint sh \
    -e OYA_AUTO_CONNECT=false -e OYA_API_KEY= -e OYA_SERVER_URL= -e OYA_NATIVE_CDP_PORT=9222 -e OYA_NATIVE_CDP_TOKEN=$token \
    ghcr.io/oya-browser/oya-browser:dev -c 'fc-cache -f >/dev/null 2>&1; fc-list : family | grep -c -i "helvetica\|arial" > /tmp/macfonts; exec /docker-entrypoint.sh' >/dev/null
  for _ in $(seq 60); do curl -sf -H "Authorization: Bearer $token" localhost:9222/json/version >/dev/null && break; sleep 1; done
  echo "$label mac-named fonts: $(docker exec $name cat /tmp/macfonts)"
  node bench.mjs --label $label --ws ws://127.0.0.1:9222/devtools/browser --token $token --only detect --detectors pixelscan,creepjs >/dev/null 2>&1 || true
  grep -v '^\s*$' results/$label/pixelscan.txt | grep -i 'masking\|spoofed\|automated' | tr '\n' ' '; echo
  docker rm -f $name >/dev/null
}
run F1-shipped shipped; run F2-nomac nomac; run F3-shipped shipped; run F4-nomac nomac
echo FDONE
