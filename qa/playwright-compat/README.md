# Playwright compatibility check

Runs a customer's Playwright flow (connect, clearCookies, goto, fill, check,
click, networkidle, isVisible, innerText, evaluate, reload, fullPage screenshot,
newPage, isEnabled, waitFor, close) against the native CDP front door of the
patched Linux engine, through a shim that logs every CDP message to
`/tmp/cdp.log`. Prints `PASS`/`FAIL` per step and `ALL PASSED` at the end.

```sh
# from browser/: build, then start the engine image with this build mounted
npm run build
TOKEN=$(openssl rand -hex 32)
docker run -d --name oya-pw --platform linux/amd64 --shm-size 2g \
  -v "$PWD/out:/app/out:ro" -e OYA_NATIVE_CDP_PORT=9222 \
  -e OYA_NATIVE_CDP_TOKEN=$TOKEN -e OYA_AUTO_CONNECT=false oya-browser-browser:latest
# wait for "[native-cdp] authenticated loopback endpoint ready" in docker logs, then:
mkdir -p /tmp/pwc && (cd /tmp/pwc && npm i playwright-core@1.59 ws)
docker exec oya-pw mkdir -p /tmp/pw
docker cp qa/playwright-compat/run.cjs oya-pw:/tmp/pw/ && docker cp /tmp/pwc/node_modules oya-pw:/tmp/pw/
docker exec -e TOKEN=$TOKEN -w /tmp/pw oya-pw node run.cjs
```

The fixture site is served inside the container on localhost:8088, so nothing
external is touched.
