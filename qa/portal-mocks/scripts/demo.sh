#!/usr/bin/env bash
# The portal demo: a menu to run everything, pick portals, install, replay, check versions or clean up.
# Every step says what happened and where to check it. It runs on older Oya releases too, and says
# what behaves differently there.
#
#   ./scripts/demo.sh                  the menu
#   ./scripts/demo.sh full             install, check, start, set up, then RadMD and Availity
#   ./scripts/demo.sh run radmd        run the prompt on these portals
#   ./scripts/demo.sh install          install, check versions, start the portals, create the profiles
#   ./scripts/demo.sh replay availity  replay saved playbooks
#   ./scripts/demo.sh versions | open | clean
#
# Needs Docker and Node 22.18+. Every run starts an Oya cloud browser on your Oya server's workers and
# reaches the portal on this machine through a temporary Cloudflare tunnel; on a server that cannot start
# cloud browsers it uses the Oya desktop app instead, so keep that open there. NO_COLOR=1 turns colors off;
# without a terminal it never waits for a key.
set -u
cd "$(dirname "$0")/.." || exit 1

MOCK=http://localhost:4400
LOGS=.demo-logs
DEFAULT_PORTALS="radmd availity"
mkdir -p "$LOGS"

# One demo at a time: a second one would reset the portals under the first.
if kill -0 "$(cat "$LOGS/demo.pid" 2>/dev/null)" 2>/dev/null && [ "$(cat "$LOGS/demo.pid")" != $$ ]; then
  printf 'The demo is already running in another terminal (process %s). Finish or close that one first.\n' "$(cat "$LOGS/demo.pid")"
  exit 1
fi
echo $$ >"$LOGS/demo.pid"
trap 'rm -f "$LOGS/demo.pid"' EXIT

# ── Looks ────────────────────────────────────────────────────────────────────────────────
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  B=$'\033[1m' D=$'\033[2m' R=$'\033[0m' RED=$'\033[31m' GRN=$'\033[32m' YEL=$'\033[33m'
  BLU=$'\033[34m' MAG=$'\033[35m' CYN=$'\033[36m'
else
  B='' D='' R='' RED='' GRN='' YEL='' BLU='' MAG='' CYN=''
fi
INTERACTIVE=false
[ -t 0 ] && [ -t 1 ] && INTERACTIVE=true

banner() {
  printf '\n%s' "$MAG$B"
  printf '  ╭──────────────────────────────────────────────────────────╮\n'
  printf '  │   Oya Browser  ·  mock provider portals demo             │\n'
  printf '  │   Availity · Carelon · RadMD, driven by the Oya SDK      │\n'
  printf '  ╰──────────────────────────────────────────────────────────╯%s\n' "$R"
}
section() {
  local rule
  local i
  rule=''
  # A counted loop, not tr: macOS tr works in bytes and garbles the multi-byte ━.
  for ((i = ${#1}; i < 52; i++)); do rule+='━'; done
  printf '\n%s━━ %s %s%s\n' "$BLU$B" "$1" "$rule" "$R"
}
ok() { printf '  %s✔%s %s\n' "$GRN" "$R" "$*"; }
warn() { printf '  %s!%s %s\n' "$YEL" "$R" "$*"; }
bad() { printf '  %s✖%s %s\n' "$RED" "$R" "$*"; }
note() { printf '  %s%s%s\n' "$D" "$*" "$R"; }
die() { bad "$*"; exit 1; }

# Runs a command quietly behind a spinner; its output goes to a log, shown only if it fails.
quiet() {
  local label=$1 log start=$SECONDS frames='⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏' i=0
  shift
  log="$LOGS/$(printf '%s' "$label" | tr -c 'a-zA-Z0-9' '-' | tr '[:upper:]' '[:lower:]').log"
  "$@" >"$log" 2>&1 &
  local pid=$!
  if [ -t 1 ]; then
    while kill -0 "$pid" 2>/dev/null; do
      printf '\r  %s%s%s %s %s(%ss)%s ' "$CYN" "${frames:i++%10:1}" "$R" "$label" "$D" $((SECONDS - start)) "$R"
      sleep 0.1
    done
    printf '\r\033[K'
  fi
  if wait "$pid"; then
    ok "$label ${D}($((SECONDS - start))s)${R}"
  else
    bad "$label failed. The end of its log ($log):"
    tail -n 15 "$log" | sed "s/^/    ${D}│${R} /"
    return 1
  fi
}

# Shows links, then waits: Enter continues, o opens the links, q quits.
checkpoint() {
  local title=$1 key
  shift
  printf '\n  %s╭─ %s%s\n' "$CYN" "$title" "$R"
  for link in "$@"; do printf '  %s│%s  %s→%s %s\n' "$CYN" "$R" "$CYN" "$R" "$link"; done
  printf '  %s╰─%s\n' "$CYN" "$R"
  $INTERACTIVE || return 0
  while true; do
    printf '  %s[Enter]%s continue  %s[o]%s open links  %s[q]%s quit  ' "$B" "$R" "$B" "$R" "$B" "$R"
    read -rsn1 key
    printf '\r\033[K'
    case "$key" in
      o | O) open_links "$@" ;;
      q | Q) printf '\n'; exit 0 ;;
      *) return 0 ;;
    esac
  done
}

# Opens every http(s) address at the end of the given lines in the default browser.
open_links() {
  local opener=xdg-open url
  [ "$(uname)" = Darwin ] && opener=open
  for line in "$@"; do
    url=${line##* }
    case "$url" in http*) "$opener" "$url" >/dev/null 2>&1 & ;; esac
  done
  note "Opened in your browser."
}

env_value() { grep "^$2=" "$1" 2>/dev/null | cut -d= -f2-; }
server_url() { env_value client/.env OYA_BASE_URL; }

# ── Steps ────────────────────────────────────────────────────────────────────────────────
check_tools() {
  section "Checking your machine"
  command -v docker >/dev/null || die "Docker is not installed: https://docs.docker.com/get-docker/"
  docker info >/dev/null 2>&1 || die "Docker is not running. Start Docker Desktop, then run this again."
  ok "Docker is running"
  command -v node >/dev/null || die "Node is not installed: https://nodejs.org/ (22.18 or newer)"
  node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=18)?0:1)' ||
    die "Node $(node -v) is too old: this needs 22.18 or newer (nvm use)"
  ok "Node $(node -v)"
}

# Asks for a key and saves it to client/.env.
ask_key() {
  local key
  $INTERACTIVE || die "client/.env needs a working OYA_API_KEY. Add it, then run this again."
  printf '  Paste your Oya API key %s(saved on this computer, never shown)%s: ' "$D" "$R"
  read -rs key
  printf '\n'
  [ -n "$key" ] || die "No key given."
  sed -i.bak "s|^OYA_API_KEY=.*|OYA_API_KEY=$key|" client/.env && rm -f client/.env.bak
}

# Whether the server accepts the saved key: a key from a deleted project or a typo fails here, not mid-demo.
key_works() {
  curl -sf -m 15 -o /dev/null -H "Authorization: Bearer $(env_value client/.env OYA_API_KEY)" "$(server_url)/api/browsers"
}

ensure_key() {
  section "Your Oya account"
  [ -f client/.env ] || cp client/.env.example client/.env
  [ -n "$(env_value client/.env OYA_API_KEY)" ] || ask_key
  until key_works; do
    warn "$(server_url) did not accept that key."
    ask_key
  done
  ok "API key from client/.env, for ${B}$(server_url)${R}"
  if [ -n "$(env_value client/.env GMAIL_REFRESH_TOKEN)" ] && [ "$(env_value server/.env MOCK_EMAIL_PROVIDER)" = gmail ]; then
    ok "RadMD's code goes to ${B}$(env_value server/.env MOCK_EMAIL_TO)${R}, and the Oya server reads it there"
  else
    warn "No Gmail set up, so RadMD will ask you for its code (README: \"Real Gmail for RadMD's code\")"
  fi
}

install() {
  section "Installing"
  quiet "Installing packages" npm install --no-audit --no-fund || die "Installing failed."
}

# Never stops the demo: an older release still runs, and this says what behaves differently.
versions() {
  section "Checking your Oya server and SDK"
  # An older component and what it changes are shown in red, so they are hard to miss.
  npm run -s versions >"$LOGS/versions.log" 2>&1
  SERVER_CURRENT=no
  grep -q '^old: Oya server' "$LOGS/versions.log" || SERVER_CURRENT=yes
  while IFS= read -r line; do
    case "$line" in
      ok:*) ok "${line#ok: }" ;;
      unknown:*) warn "${line#unknown: }" ;;
      old:*) printf '  %s! %s%s\n' "$RED$B" "${line#old: }" "$R" ;;
      *) printf '    %s%s%s\n' "$RED" "$line" "$R" ;;
    esac
  done <"$LOGS/versions.log"
}

start_portals() {
  section "Starting the portals"
  quiet "Building and starting the portals (Docker)" npm start || die "The portals did not start: docker compose logs portals"
  checkpoint "Three mock portals and an inbox are running on your machine" \
    "Launcher, every test account and member: $MOCK" \
    "Availity: http://availity.mock.localhost:4400" \
    "Carelon: http://providerportal.mock.localhost:4400" \
    "RadMD: http://radmd.mock.localhost:4400" \
    "Codes the portals send: $MOCK/mock/inbox"
}

setup_profiles() {
  section "Creating the profiles on your Oya server"
  npm run -s setup 2>&1 | sed "s/^/  /"
  [ "${PIPESTATUS[0]}" = 0 ] || die "Setup failed. Check the key and server in client/.env."
  checkpoint "Each portal has a profile with its login and how to get its code" \
    "Profiles in your Oya dashboard: $(server_url)/dashboard" \
    "The code that made them: client/setup.ts"
}

# Prints what the portal just received, from its ledger.
last_request() {
  # shellcheck disable=SC2016 # the single-quoted script is JavaScript; its ${} is for node, not the shell
  node -e '
    fetch(process.argv[1] + "/mock/state").then((r) => r.json()).then(({ submitted }) => {
      const a = submitted.at(-1);
      if (!a) return console.log("  No request was submitted.");
      console.log(`  ${process.argv[2]}✔${process.argv[3]} Request ${a.ref}: ${a.status} (member ${a.member}, CPT ${a.cpt})`);
      if (a.attachment) console.log(`  ${process.argv[2]}✔${process.argv[3]} Attached ${a.attachment.name} (${a.attachment.bytes} bytes)`);
    }).catch(() => console.log("  Could not read the portal ledger."));' "$MOCK" "$GRN" "$R"
}

# Whether a process with this id is running.
alive() { [ -n "$1" ] && kill -0 "$1" 2>/dev/null; }

# Before a run: an earlier one still going (a closed terminal, another window) would be signed out
# by this run's reset, and there is one tunnel and one desktop app. Wait for it, or stop it.
no_other_run() {
  local holder key
  holder=$(cat client/.run.lock 2>/dev/null)
  alive "$holder" || return 0
  printf '  %s! Another portal run is still going%s %s(process %s: %s)%s\n' "$YEL$B" "$R" "$D" "$holder" \
    "$(ps -o command= -p "$holder" | cut -c1-40)" "$R"
  if $INTERACTIVE; then
    printf '  %s[w]%s wait for it  %s[s]%s stop it  %s[q]%s quit  ' "$B" "$R" "$B" "$R" "$B" "$R"
    read -rsn1 key
    printf '\r\033[K'
    case "$key" in
      s | S) kill "$holder" 2>/dev/null; sleep 1; rm -f client/.run.lock; ok "Stopped the other run"; return 0 ;;
      q | Q) exit 0 ;;
    esac
  fi
  note "Waiting for it to finish..."
  while alive "$holder"; do sleep 2; done
  ok "The other run finished"
}

# Runs one client command for a portal inside a framed panel, recording the outcome.
agent_panel() {
  local action=$1 portal=$2 start=$SECONDS status
  no_other_run
  printf '  %s┌─ agent · %s %s%s\n' "$D" "$action" "$portal" "$R"
  npm run -s "$action" -w client -- "$portal"
  status=$?
  printf '  %s└─ %ss%s\n' "$D" $((SECONDS - start)) "$R"
  if [ "$status" = 0 ]; then
    RESULTS+=("${GRN}✔${R} $action $portal ${D}($((SECONDS - start))s)${R}")
  else
    RESULTS+=("${RED}✖${R} $action $portal ${D}($((SECONDS - start))s)${R}")
  fi
  return "$status"
}

run_prompt() {
  local portal=$1
  # skip_radmd "$portal" prompt && return 0
  section "$portal · the agent submits a request"
  note "Runs on an Oya cloud browser (watch it at the live view link below), or the desktop app if your server has none."
  note "Prompt: client/prompt.txt · data: client/cases.ts"
  note "The portal gets a temporary public https address (a Cloudflare quick tunnel), closed after the run."
  [ "$portal" = radmd ] && note "RadMD emails its sign-in code; with Gmail set up, the Oya server reads it from your inbox."
  if agent_panel prompt "$portal"; then
    last_request
    checkpoint "Saved as the playbook mock-$portal-authorization" \
      "The request in full: $MOCK/mock/requests" \
      "The playbook: $(server_url)/dashboard"
  else
    checkpoint "The run failed; its message is above" \
      "What the portal received: $MOCK/mock/requests" \
      "Codes sent during sign-in: $MOCK/mock/inbox"
  fi
}

run_replay() {
  local portal=$1
  skip_radmd "$portal" replay && return 0
  section "$portal · replaying the playbook, without the LLM"
  if agent_panel replay "$portal"; then
    last_request
    checkpoint "Replayed" "The request in full: $MOCK/mock/requests"
  else
    checkpoint "The replay failed; its message is above" "What the portal received: $MOCK/mock/requests"
  fi
}

# Whether the Oya server is at the release RadMD needs (reading its emailed code); checked once. A server
# that does not report its release is given the benefit of the doubt: only a known older one is skipped.
SERVER_CURRENT=""
server_current() {
  if [ -z "$SERVER_CURRENT" ]; then
    SERVER_CURRENT=no
    npm run -s versions 2>/dev/null | grep -q '^old: Oya server' || SERVER_CURRENT=yes
  fi
  [ "$SERVER_CURRENT" = yes ]
}

# RadMD signs in with a code emailed during sign-in, which an older Oya server misses: skip it there.
skip_radmd() {
  [ "$1" = radmd ] || return 1
  server_current && return 1
  section "$1 · skipped"
  printf '  %s! Skipping RadMD: your Oya server is older than %s.%s\n' "$RED$B" "$(sed -n "s/^export const MIN_VERSION = '\(.*\)';/\1/p" client/versions.ts)" "$R"
  printf '    %sRadMD emails its sign-in code during sign-in, and an older server misses it. Update the server, then run: ./scripts/demo.sh run radmd%s\n' "$RED" "$R"
  RESULTS+=("${YEL}⏭${R} $2 radmd ${D}(skipped: Oya server too old)${R}")
  return 0
}

clean_up() {
  section "Cleaning up"
  quiet "Removing the MOCKED profiles and playbooks from your Oya server" npm run -s clean
  quiet "Stopping the portals" npm stop
}

summary() {
  [ ${#RESULTS[@]} -eq 0 ] && return 0
  section "Summary"
  for line in "${RESULTS[@]}"; do printf '  %s\n' "$line"; done
  RESULTS=()
}

# ── Flows ────────────────────────────────────────────────────────────────────────────────
RESULTS=()
prepare() { check_tools && ensure_key && install && versions && start_portals && setup_profiles; }
prompts() { for p in "$@"; do run_prompt "$p"; done; summary; }
replays() { for p in "$@"; do run_replay "$p"; done; summary; }

# Asks which portals, leaving the answer in PICKED.
pick_portals() {
  local answer word
  printf '\n  Which portals? %s(space-separated, Enter for: %s)%s\n' "$D" "$DEFAULT_PORTALS" "$R"
  printf '  %s1%s radmd   %s2%s availity   %s3%s carelon\n  > ' "$B" "$R" "$B" "$R" "$B" "$R"
  read -r answer
  PICKED=""
  for word in ${answer:-$DEFAULT_PORTALS}; do
    case "$word" in
      1 | radmd) PICKED="$PICKED radmd" ;;
      2 | availity) PICKED="$PICKED availity" ;;
      3 | carelon) PICKED="$PICKED carelon" ;;
      *) warn "Skipping \"$word\": not a portal" ;;
    esac
  done
}

menu_item() { printf '   %s%s%s  %-22s %s%s%s\n' "$CYN$B" "$1" "$R" "$2" "$D" "$3" "$R"; }

menu() {
  local choice
  banner
  while true; do
    printf '\n  %sWhat would you like to do?%s\n\n' "$B" "$R"
    menu_item 1 "Run the full demo" "install, check, start, set up, then RadMD and Availity"
    menu_item 2 "Run chosen portals" "the agent submits a request and saves a playbook"
    menu_item 3 "Install and start" "install, check versions, start the portals, create profiles"
    menu_item 4 "Replay playbooks" "the saved steps again, without the LLM"
    menu_item 5 "Check versions" "your Oya server and SDK"
    menu_item 6 "Open the portals" "the launcher, inbox and requests in your browser"
    menu_item 7 "Clean up" "remove the profiles and playbooks, stop the portals"
    menu_item q "Quit" ""
    printf '\n  > '
    read -rsn1 choice
    printf '%s\n' "$choice"
    # shellcheck disable=SC2086 # the portal lists are meant to split into words
    case "$choice" in
      1) prepare && prompts $DEFAULT_PORTALS ;;
      2) pick_portals && [ -n "$PICKED" ] && prompts $PICKED ;;
      3) prepare ;;
      4) pick_portals && [ -n "$PICKED" ] && replays $PICKED ;;
      5) versions ;;
      6) open_links "$MOCK" "$MOCK/mock/inbox" "$MOCK/mock/requests" ;;
      7) clean_up ;;
      q | Q | '') printf '\n  %sBye.%s\n\n' "$D" "$R"; exit 0 ;;
      *) warn "Choose 1-7 or q." ;;
    esac
  done
}

# ── Entry ────────────────────────────────────────────────────────────────────────────────
command=${1:-}
[ $# -gt 0 ] && shift
# shellcheck disable=SC2086 # DEFAULT_PORTALS is meant to split into words
case "$command" in
  '') if $INTERACTIVE; then menu; else banner; prepare && prompts $DEFAULT_PORTALS; fi ;;
  full) banner; prepare && prompts $DEFAULT_PORTALS ;;
  install) banner; prepare ;;
  run) banner; if [ $# -gt 0 ]; then prompts "$@"; else prompts $DEFAULT_PORTALS; fi ;;
  replay) banner; if [ $# -gt 0 ]; then replays "$@"; else replays $DEFAULT_PORTALS; fi ;;
  versions) versions ;;
  open) open_links "$MOCK" "$MOCK/mock/inbox" "$MOCK/mock/requests" ;;
  clean) clean_up ;;
  *) die "Unknown command \"$command\". Try: full, run <portal…>, install, replay <portal…>, versions, open, clean" ;;
esac
