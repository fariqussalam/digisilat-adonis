#!/usr/bin/env bash
#
# scripts/verify.sh — gate for the DigiSilat rewrite.
#
# Runs every parity suite that has a configured target, prints a summary table,
# and exits non-zero if anything failed.
#
#   BASE_URL=http://127.0.0.1:3000 DB_PATH=data/digisilat.sqlite scripts/verify.sh
#   BASE_URL=http://127.0.0.1:3000 LEGACY_URL=http://127.0.0.1:13333 \
#     DB_PATH=data/digisilat.sqlite scripts/verify.sh
#   scripts/verify.sh --legacy-url http://127.0.0.1:13333 --self-test   # oracle self-test
#
# Targets:
#   BASE_URL    the new Bun app under test          (http/socket/service/visual)
#   LEGACY_URL  the legacy oracle on :13333         (visual reference; self-test)
#   DB_PATH     SQLite DB to compare to the seed    (db)
#
# Exit codes: 0 everything passed (skips allowed), 1 at least one failure,
# 2 setup problem (bun missing, no target configured, bad usage).
#
# Suites archive machine-readable reports under scripts/verify/.artifacts/reports/
# and re-render them on the terminal, including first-diff context on failure.

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SELF="$SCRIPT_DIR/verify"
REPORTS="$SELF/.artifacts/reports"

BASE_URL="${BASE_URL:-}"
LEGACY_URL="${LEGACY_URL:-}"
DB_PATH="${DB_PATH:-}"
ONLY=""
SELF_TEST=0
SWEEP_MODE=0
SCREENSHOTS_MODE="auto"   # auto | on | off

log()  { printf '%s\n' "$*"; }
warn() { printf '%s\n' "$*" >&2; }
usage() {
  sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//'
  cat <<'EOF'

Options:
  --base-url <url>      App under test (default $BASE_URL)
  --legacy-url <url>    Legacy oracle (default $LEGACY_URL)
  --db <path>           SQLite DB to compare (default $DB_PATH)
  --only <a,b,c>        Only these suites: http,service,socket,db,screenshots
  --self-test           Force http/socket onto LEGACY_URL (oracle self-test);
                        defaults DB to fixtures/legacy/db/digisilat.seed.sqlite
  --sweep               Also run the P6 full GET sweep (http-parity --all); needs
                        BASE_URL + LEGACY_URL. Also selectable with --only sweep.
  --screenshots         Force single-side screenshot capture even without both URLs
  --no-screenshots      Skip screenshots
  -h, --help            This help
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --base-url)    BASE_URL="${2:-}"; shift 2 ;;
    --legacy-url)  LEGACY_URL="${2:-}"; shift 2 ;;
    --db)          DB_PATH="${2:-}"; shift 2 ;;
    --only)        ONLY="${2:-}"; shift 2 ;;
    --self-test)   SELF_TEST=1; shift ;;
    --sweep)       SWEEP_MODE=1; shift ;;
    --screenshots) SCREENSHOTS_MODE="on"; shift ;;
    --no-screenshots) SCREENSHOTS_MODE="off"; shift ;;
    -h|--help)     usage; exit 0 ;;
    *) warn "verify.sh: unknown argument: $1 (try --help)"; exit 2 ;;
  esac
done

if ! command -v bun >/dev/null 2>&1; then
  warn "verify.sh: bun not found on PATH"
  exit 2
fi

mkdir -p "$REPORTS"
BASE_URL="${BASE_URL%/}"
LEGACY_URL="${LEGACY_URL%/}"

suite_selected() {
  [ -z "$ONLY" ] && return 0
  case ",$ONLY," in
    *",$1,"*) return 0 ;;
    *) return 1 ;;
  esac
}

# True only when --only explicitly names the suite (used for opt-in sweep).
only_includes() {
  [ -n "$ONLY" ] || return 1
  case ",$ONLY," in
    *",$1,"*) return 0 ;;
    *) return 1 ;;
  esac
}

NAMES=()
TARGETS=()
STATUSES=()
TIMES=()
DETAILS=()
REPORT_PATHS=()

add_row() {
  NAMES+=("$1"); TARGETS+=("$2"); STATUSES+=("$3"); TIMES+=("$4"); DETAILS+=("$5"); REPORT_PATHS+=("$6")
}

add_skip() {
  add_row "$1" "$2" "SKIP" "-" "$3" ""
}

render_report() {
  local report="$1" logfile="$2"
  if [ -s "$report" ] && bun "$SELF/lib/render-report.ts" "$report" --diff 2>/dev/null; then
    return 0
  fi
  if [ -s "$logfile" ]; then
    warn "  (report not parseable; suite stderr follows)"
    sed 's/^/  /' "$logfile" | tail -30 >&2
  fi
  return 1
}

extract_detail() {
  local report="$1"
  bun -e '
const fs = require("fs")
try {
  const r = JSON.parse(fs.readFileSync(process.argv[1], "utf8"))
  const s = r.summary
  const compared = s.passed + s.failed
  const parity = s.parityPercent === null ? "" : ` (${s.parityPercent.toFixed(2)}%)`
  let detail = `${s.passed}/${compared}${parity}`
  if (s.skipped > 0) detail += `, ${s.skipped} skip`
  const first = (r.checks || []).find((c) => c.status === "fail")
  if (first) detail += ` — ${first.name}${first.detail ? ": " + first.detail : ""}`
  process.stdout.write(detail.slice(0, 180))
} catch (_) {
  process.stdout.write("no report")
}
' "$report" 2>/dev/null
}

# run_suite <name> <target> <command...>
run_suite() {
  local name="$1" target="$2"; shift 2
  local report="$REPORTS/$name.json"
  local logfile="$REPORTS/$name.log"
  local started ended ms code

  log ""
  log "── $name ── $target"
  started="$(date +%s%3N)"
  "$@" --json >"$report" 2>"$logfile"
  code=$?
  ended="$(date +%s%3N)"
  ms=$((ended - started))

  render_report "$report" "$logfile" || true

  local status detail
  case "$code" in
    0) status="PASS" ;;
    1) status="FAIL" ;;
    2)
      if grep -Eiq 'adapter not ready|"notReady": true|not ready:' "$report" 2>/dev/null; then
        status="NOT-READY"
        if [ "${VERIFY_STRICT_SERVICES:-0}" = "1" ]; then status="FAIL"; fi
      else
        status="ERROR"
      fi
      ;;
    *) status="ERROR" ;;
  esac
  detail="$(extract_detail "$report")"
  [ -z "$detail" ] && detail="exit $code"
  add_row "$name" "$target" "$status" "$(awk "BEGIN{printf \"%.2fs\", $ms/1000}")" "$detail" "$report"
}

# ---------------------------------------------------------------- targets --
HTTP_TARGET=""
SOCKET_TARGET=""
if [ -n "$LEGACY_URL" ] && { [ "$SELF_TEST" = "1" ] || [ -z "$BASE_URL" ]; }; then
  HTTP_TARGET="$LEGACY_URL"
  SOCKET_TARGET="$LEGACY_URL"
fi
if [ -z "$HTTP_TARGET" ] && [ -n "$BASE_URL" ]; then
  HTTP_TARGET="$BASE_URL"
  SOCKET_TARGET="$BASE_URL"
fi

EFFECTIVE_DB=""
DB_LABEL=""
if [ -n "$DB_PATH" ]; then
  EFFECTIVE_DB="$DB_PATH"
  DB_LABEL="$DB_PATH"
elif [ "$SELF_TEST" = "1" ]; then
  EFFECTIVE_DB="fixtures/legacy/db/digisilat.seed.sqlite"
  DB_LABEL="$EFFECTIVE_DB"
elif [ -f "$ROOT/data/digisilat.sqlite" ]; then
  EFFECTIVE_DB="data/digisilat.sqlite"
  DB_LABEL="$EFFECTIVE_DB"
fi

# ------------------------------------------------------------------- http --
if suite_selected http; then
  if [ -n "$HTTP_TARGET" ]; then
    label="$HTTP_TARGET"
    [ "$HTTP_TARGET" = "$LEGACY_URL" ] && [ "$HTTP_TARGET" != "$BASE_URL" ] && label="$HTTP_TARGET (oracle self-test)"
    run_suite http-parity "$label" bun "$SELF/http-parity.ts" --base-url "$HTTP_TARGET"
  else
    add_skip http-parity "-" "no BASE_URL/LEGACY_URL configured"
  fi
fi

# ------------------------------------------------------------- full sweep --
if [ "$SWEEP_MODE" = "1" ] || only_includes sweep; then
  if [ -n "$BASE_URL" ] && [ -n "$LEGACY_URL" ]; then
    run_suite http-parity-all "$BASE_URL vs $LEGACY_URL" bun "$SELF/http-parity.ts" \
      --all --base-url "$BASE_URL" --legacy-url "$LEGACY_URL"
  else
    add_skip http-parity-all "-" "full sweep needs BASE_URL and LEGACY_URL"
  fi
fi

# ---------------------------------------------------------------- service --
if suite_selected service; then
  if [ -n "$BASE_URL" ] || [ -n "$DB_PATH" ] || [ "$SELF_TEST" = "1" ]; then
    run_suite service-parity "in-process adapter" bun "$SELF/service-parity.ts"
  else
    add_skip service-parity "-" "no app context configured (BASE_URL/DB_PATH)"
  fi
fi

# --------------------------------------------------------------------- db --
# Read-only and state-sensitive: run BEFORE the mutating socket suite, which
# writes scores into the seeded DB (rule: `bun run db:seed --force` first).
if suite_selected db; then
  if [ -n "$EFFECTIVE_DB" ]; then
    run_suite db-parity "$DB_LABEL" bun "$SELF/db-parity.ts" --db "$EFFECTIVE_DB"
  else
    add_skip db-parity "-" "no DB_PATH and data/digisilat.sqlite is absent"
  fi
fi

# ----------------------------------------------------------------- socket --
if suite_selected socket; then
  if [ -n "$SOCKET_TARGET" ]; then
    label="$SOCKET_TARGET"
    [ "$SOCKET_TARGET" = "$LEGACY_URL" ] && [ "$SOCKET_TARGET" != "$BASE_URL" ] && label="$SOCKET_TARGET (oracle self-test)"
    run_suite socket-parity "$label" bun "$SELF/socket-parity.ts" --base-url "$SOCKET_TARGET"
  else
    add_skip socket-parity "-" "no BASE_URL/LEGACY_URL configured"
  fi
fi

# ------------------------------------------------------------ screenshots --
if suite_selected screenshots && [ "$SCREENSHOTS_MODE" != "off" ]; then
  if [ -n "$BASE_URL" ] && [ -n "$LEGACY_URL" ]; then
    run_suite screenshots "$BASE_URL vs $LEGACY_URL" bun "$SELF/screenshots.ts" \
      --base-url "$BASE_URL" --legacy-url "$LEGACY_URL"
  elif [ "$SCREENSHOTS_MODE" = "on" ]; then
    side_url="${BASE_URL:-$LEGACY_URL}"
    run_suite screenshots "$side_url" bun "$SELF/screenshots.ts" --base-url "$side_url"
  else
    add_skip screenshots "-" "needs BASE_URL and LEGACY_URL (or --screenshots for capture only)"
  fi
fi

# ---------------------------------------------------------------- summary --
if [ "${#NAMES[@]}" -eq 0 ]; then
  warn "verify.sh: no suites were selected/configured."
  warn "  e.g. BASE_URL=http://127.0.0.1:3000 DB_PATH=data/digisilat.sqlite scripts/verify.sh"
  exit 2
fi

name_w=5; target_w=6; result_w=9; time_w=4
for i in "${!NAMES[@]}"; do
  [ "${#NAMES[$i]}" -gt "$name_w" ] && name_w=${#NAMES[$i]}
  [ "${#TARGETS[$i]}" -gt "$target_w" ] && target_w=${#TARGETS[$i]}
  [ "${#STATUSES[$i]}" -gt "$result_w" ] && result_w=${#STATUSES[$i]}
  [ "${#TIMES[$i]}" -gt "$time_w" ] && time_w=${#TIMES[$i]}
done
[ "$target_w" -gt 48 ] && target_w=48
[ "$name_w" -gt 16 ] && name_w=16

log ""
log "┌─ Summary ─────────────────────────────────────────────────────────────"
printf "│ %-*s  %-*s  %-*s  %-*s  %s\n" "$name_w" "SUITE" "$target_w" "TARGET" "$result_w" "RESULT" "$time_w" "TIME" "DETAIL"
log "├───────────────────────────────────────────────────────────────────────"
failures=0
warnings=0
executed=0
for i in "${!NAMES[@]}"; do
  target_display="${TARGETS[$i]}"
  if [ "${#target_display}" -gt "$target_w" ]; then
    target_display="…${target_display:$(( ${#target_display} - target_w + 1 ))}"
  fi
  status_display="${STATUSES[$i]}"
  if [ -t 1 ]; then
    case "$status_display" in
      PASS) status_display=$'\033[32mPASS\033[0m' ;;
      FAIL|ERROR) status_display=$'\033[31m'"$status_display"$'\033[0m' ;;
      NOT-READY|SKIP) status_display=$'\033[33m'"$status_display"$'\033[0m' ;;
    esac
  fi
  printf "│ %-*s  %-*s  %-*s  %-*s  %s\n" "$name_w" "${NAMES[$i]}" "$target_w" "$target_display" "$result_w" "$status_display" "$time_w" "${TIMES[$i]}" "${DETAILS[$i]}"
  case "${STATUSES[$i]}" in
    FAIL|ERROR) failures=$((failures + 1)); executed=$((executed + 1)) ;;
    NOT-READY) warnings=$((warnings + 1)); executed=$((executed + 1)) ;;
    SKIP) warnings=$((warnings + 1)) ;;
    PASS) executed=$((executed + 1)) ;;
  esac
done
log "└───────────────────────────────────────────────────────────────────────"

if [ "$executed" -eq 0 ]; then
  warn ""
  warn "verify.sh: no suite had a configured target (all skipped)."
  warn "  e.g. BASE_URL=http://127.0.0.1:3000 DB_PATH=data/digisilat.sqlite scripts/verify.sh"
  warn "  or:  scripts/verify.sh --legacy-url http://127.0.0.1:13333 --self-test"
  exit 2
fi

if [ "$failures" -gt 0 ]; then
  warn ""
  warn "verify.sh: $failures suite(s) failed. Reports: $REPORTS"
  for i in "${!NAMES[@]}"; do
    case "${STATUSES[$i]}" in
      FAIL|ERROR) warn "  - ${NAMES[$i]}: ${REPORT_PATHS[$i]}" ;;
    esac
  done
  exit 1
fi

if [ "$warnings" -gt 0 ]; then
  log ""
  log "verify.sh: all executed suites passed ($warnings skipped/not-ready). Reports: $REPORTS"
else
  log ""
  log "verify.sh: all suites passed. Reports: $REPORTS"
fi
exit 0
