#!/usr/bin/env bash
#
# stop.sh - convenience wrapper around `run.sh --stop`.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec "$SCRIPT_DIR/run.sh" --stop "$@"
