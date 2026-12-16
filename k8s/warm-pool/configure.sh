#!/usr/bin/env bash
# Read deployment inputs from the secret environment only. Never pass them as kubectl arguments.
set -euo pipefail
exec python3 -B "$(dirname "$0")/configure.py" "$@"
