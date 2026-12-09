#!/usr/bin/env bash
# One command to reproduce the comparison: Oya's agent on the Oya browser against
# browser-use on a stock Chrome, over the same tasks, model and judge, then the
# table of both. Everything it needs beyond this repo (a Python env with
# browser-use in it) is made on first run and reused after.
#
#   qa/agent-bench/bench.sh                      8 tasks, gemini-3.8-flash
#   qa/agent-bench/bench.sh --tasks 30           more tasks
#   qa/agent-bench/bench.sh --model gpt-5.2      another model (key by provider)
#   qa/agent-bench/bench.sh --stealth            browsers instead: Oya vs Chrome vs Steel
#
# Keys: GEMINI_API_KEY, OPENAI_API_KEY or ANTHROPIC_API_KEY in the environment,
# whichever the model needs. Nothing is printed or written from them.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TASKS=8
MODEL="gemini-3.8-flash"
OUT=""
STEALTH=0
MAX_STEPS=60

while [ $# -gt 0 ]; do
  case "$1" in
    --tasks) TASKS="$2"; shift 2 ;;
    --model) MODEL="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;;
    --max-steps) MAX_STEPS="$2"; shift 2 ;;
    --stealth) STEALTH=1; shift ;;
    -h|--help) sed -n '2,14p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option $1 (see --help)" >&2; exit 2 ;;
  esac
done

command -v node >/dev/null || { echo "node is required" >&2; exit 1; }
OUT="${OUT:-$HERE/runs/bench-$(date +%Y%m%d-%H%M%S)}"
mkdir -p "$OUT"

if [ "$STEALTH" = "1" ]; then
  # Steel is optional: without its container the run compares Oya against Chrome.
  BROWSERS="oya,chrome"
  if command -v docker >/dev/null && docker info >/dev/null 2>&1; then
    docker rm -f steel-bench >/dev/null 2>&1 || true
    if docker run -d --rm --name steel-bench -p 3010:3000 ghcr.io/steel-dev/steel-browser-api:latest >/dev/null 2>&1; then
      trap 'docker stop steel-bench >/dev/null 2>&1 || true' EXIT
      BROWSERS="oya,chrome,steel"
      sleep 10
    fi
  fi
  echo "== browsers: $BROWSERS, 25 pages =="
  exec node "$HERE/stealth.mjs" --browsers "$BROWSERS" --out "$OUT/stealth"
fi

# browser-use runs in its own Python env, made once and reused.
VENV="$HERE/.bu-env"
if [ ! -x "$VENV/bin/python" ]; then
  command -v uv >/dev/null || { echo "uv is required to install browser-use (https://docs.astral.sh/uv/)" >&2; exit 1; }
  echo "== installing browser-use (first run only) =="
  uv venv "$VENV" >/dev/null
  uv pip install --python "$VENV/bin/python" browser-use >/dev/null
fi

echo "== $TASKS tasks, $MODEL: Oya agent on the Oya browser =="
node "$HERE/run.mjs" --bench online-mind2web --split train --limit "$TASKS" --model "$MODEL" \
  --browser oya --concurrency 1 --max-iterations "$MAX_STEPS" --out "$OUT/oya"

echo "== $TASKS tasks, $MODEL: browser-use on Chrome =="
node "$HERE/compete.mjs" --bench online-mind2web --split train --limit "$TASKS" --model "$MODEL" \
  --max-steps "$MAX_STEPS" --python "$VENV/bin/python" --out "$OUT/browser-use"

echo
node "$HERE/compare.mjs" "$OUT/oya" "$OUT/browser-use"
