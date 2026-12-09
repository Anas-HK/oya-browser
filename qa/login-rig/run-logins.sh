#!/usr/bin/env bash
# Brings the login rig up and walks a persona through every login path.
#
#   ./run-logins.sh            # use whatever is on :8080, or start Keycloak
#   ./run-logins.sh --docker   # force the docker-compose rig (adds Mailpit)
#   ./run-logins.sh --down     # stop whichever rig is running
#
# The JVM path needs the Keycloak distribution unpacked at KC_HOME and a JDK 21
# at JAVA_HOME; see README.md for the two commands that put them there.
set -euo pipefail
cd "$(dirname "$0")"

KC_URL=${KC_URL:-http://127.0.0.1:8080}
KC_HOME=${KC_HOME:-$HOME/.cache/oya-login-rig/keycloak-26.7.4}
JAVA_HOME=${JAVA_HOME:-/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home}
LOG=${LOG:-/tmp/keycloak-login-rig.log}

/usr/bin/true
realm_up() { [ "$(curl -s -o /dev/null -w '%{http_code}' "$KC_URL/realms/oya-test")" = '200' ]; }

case "${1:-}" in
  --down)
    docker compose down -v 2>/dev/null || true
    pkill -f 'kc.script.pid' 2>/dev/null || true
    echo 'rig stopped'
    exit 0
    ;;
  --docker)
    docker compose up -d
    ;;
  *)
    if realm_up; then
      echo "Keycloak already answering at $KC_URL"
    elif [ -x "$KC_HOME/bin/kc.sh" ]; then
      # The realm is imported from data/import, so a copy lives beside the JVM.
      mkdir -p "$KC_HOME/data/import"
      cp realm.json "$KC_HOME/data/import/realm.json"
      echo "starting Keycloak from $KC_HOME (log: $LOG)"
      (cd "$KC_HOME" && JAVA_HOME="$JAVA_HOME" KC_BOOTSTRAP_ADMIN_USERNAME=admin \
        KC_BOOTSTRAP_ADMIN_PASSWORD=admin ./bin/kc.sh start-dev --import-realm \
        --http-port=8080 > "$LOG" 2>&1 &)
    else
      echo "No Keycloak at $KC_URL and none unpacked at $KC_HOME."
      echo "Either run ./run-logins.sh --docker, or unpack the distribution (README.md)."
      exit 1
    fi
    ;;
esac

printf 'waiting for the realm'
for _ in $(seq 1 60); do
  if realm_up; then
    echo ' — ready'
    # The hermetic preload keeps server/.env out of this, so the rig never
    # reaches a live Supabase or Daytona by accident.
    node --import ../../server/tests/support/hermetic.js ./run-logins.mjs || keycloak_failed=1
    node --import ../../server/tests/support/hermetic.js ./run-shapes.mjs || shapes_failed=1
    exit $(( ${keycloak_failed:-0} + ${shapes_failed:-0} ))
  fi
  printf '.'
  sleep 2
done

echo
echo "Keycloak never answered at $KC_URL/realms/oya-test — check $LOG"
exit 1
