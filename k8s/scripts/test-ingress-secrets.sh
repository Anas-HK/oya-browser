#!/usr/bin/env bash
# A failed configuration read must never patch the shared Service or expose operator inputs.
set -euo pipefail
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
export LOG="$dir/calls" OYA_GKE_CONTEXT=fixture-context
cat > "$dir/kubectl" <<'STUB'
#!/bin/bash
echo "$@" >> "$LOG"
if [[ "$*" == 'config current-context' ]]; then echo fixture-context; exit "${CONTEXT_STATUS:-0}"; fi
if [[ "$*" == *'get cm'* ]]; then echo fixture-private >&2; exit 1; fi
exit 0
STUB
chmod +x "$dir/kubectl"
script="$(dirname "$0")/../ingress/cloudflare-real-ip.sh"
if CONTEXT_STATUS=1 PATH="$dir:$PATH" bash "$script" rollback > "$dir/context" 2>&1; then exit 1; fi
if grep -Eq 'get cm|patch|fixture-' "$LOG" "$dir/context"; then exit 1; fi
if PATH="$dir:$PATH" bash "$script" rollback > "$dir/output" 2>&1; then exit 1; fi
grep -q 'get cm' "$LOG"
if grep -Eq 'patch|fixture-' "$LOG" "$dir/output"; then exit 1; fi
echo "PASS ingress rollback stops on failed read"
