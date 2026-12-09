#!/usr/bin/env bash
# Does image $1 crash on $2? Three fresh containers, straight to the URL.
set -u
img=$1 url=$2 T=$(openssl rand -hex 24)
for i in 1 2 3; do
  docker rm -f crash >/dev/null 2>&1
  docker run -d --name crash --network host --shm-size=2g -e OYA_AUTO_CONNECT=false -e OYA_API_KEY= -e OYA_SERVER_URL= \
    -e OYA_NATIVE_CDP_PORT=9222 -e OYA_NATIVE_CDP_TOKEN=$T "$img" >/dev/null
  for _ in $(seq 60); do curl -sf -H "Authorization: Bearer $T" localhost:9222/json/version >/dev/null && break; sleep 1; done
  node nav.mjs $T "$url" 25000; sleep 2
  echo "run $i: $(docker inspect -f '{{.State.Status}} exit={{.State.ExitCode}}' crash) segv=$(docker logs crash 2>&1 | grep -c 'Segmentation fault') fatal=$(docker logs crash 2>&1 | grep -c FATAL)"
done
docker logs crash > crash-last.log 2>&1; docker rm -f crash >/dev/null
