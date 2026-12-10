#!/usr/bin/env bash
#
# scripts/docker-smoke.sh — P6 acceptance: build the image, run it on a named
# volume with an ephemeral host port, wait for the Docker HEALTHCHECK to go
# healthy, assert the key routes + a static asset, then stop and clean up.
#
#   scripts/docker-smoke.sh              # build + run + assert + clean up
#   IMAGE=dgisilat-bun:test KEEP=1 scripts/docker-smoke.sh   # keep container/volume for inspection
#
# The volume is created empty on every run (unless KEEP=1), so a PASS proves the
# entrypoint imported the bundled golden seed into a fresh volume. Idempotent:
# any previous container/volume with the same names is removed first.
#
# Exit codes: 0 all assertions passed, 1 build/run/assertion failure.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="${IMAGE:-digisilat-bun:test}"
CONTAINER="${CONTAINER:-digisilat-smoke}"
VOLUME="${VOLUME:-digisilat-smoke-data}"
KEEP="${KEEP:-0}"
APP_KEY="${APP_KEY:-docker-smoke-only-digisilat-0123456789abcdef}"
INTERNAL_PORT=3333
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-150}"

PASS=0
FAIL=0
ROWS=()

log()  { printf '%s\n' "$*"; }
ok()   { PASS=$((PASS + 1)); ROWS+=("$(printf '%-36s %-6s %-30s %s' "$1" "$2" "$3" 'PASS')"); }
bad()  { FAIL=$((FAIL + 1)); ROWS+=("$(printf '%-36s %-6s %-30s %s' "$1" "$2" "$3" 'FAIL')"); }

cleanup() {
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  if [ "$KEEP" != "1" ]; then
    docker volume rm "$VOLUME" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT INT TERM

command -v docker >/dev/null 2>&1 || { log "docker-smoke: docker not found on PATH"; exit 1; }
command -v curl   >/dev/null 2>&1 || { log "docker-smoke: curl not found on PATH"; exit 1; }
docker info >/dev/null 2>&1 || { log "docker-smoke: cannot talk to the Docker daemon"; exit 1; }

log "==> build $IMAGE (context: $ROOT)"
if ! docker build -t "$IMAGE" "$ROOT"; then
  log "docker-smoke: FAILED to build the image"
  exit 1
fi

# Idempotent: drop leftovers, then start from an empty named volume.
cleanup
docker volume create "$VOLUME" >/dev/null || { log "docker-smoke: cannot create volume $VOLUME"; exit 1; }

log "==> run $CONTAINER (volume $VOLUME:/app/data, ephemeral host port)"
if ! docker run -d --name "$CONTAINER" \
      -e "APP_KEY=$APP_KEY" \
      -p "127.0.0.1::${INTERNAL_PORT}" \
      -v "$VOLUME:/app/data" \
      "$IMAGE" >/dev/null; then
  log "docker-smoke: FAILED to start the container"
  docker logs "$CONTAINER" 2>&1 | tail -40 || true
  exit 1
fi

HOST_PORT="$(docker port "$CONTAINER" "${INTERNAL_PORT}/tcp" 2>/dev/null | head -1 | sed 's/.*://')"
if [ -z "$HOST_PORT" ]; then
  log "docker-smoke: FAILED to resolve the published host port"
  docker logs "$CONTAINER" 2>&1 | tail -40 || true
  exit 1
fi
BASE_URL="http://127.0.0.1:${HOST_PORT}"
log "==> app published on $BASE_URL"

log "==> wait for Docker health (timeout ${HEALTH_TIMEOUT}s)"
HEALTHY=0
for _ in $(seq 1 "$HEALTH_TIMEOUT"); do
  STATE="$(docker inspect -f '{{.State.Status}}' "$CONTAINER" 2>/dev/null || echo missing)"
  HEALTH="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$CONTAINER" 2>/dev/null || echo missing)"
  case "$HEALTH" in
    healthy) HEALTHY=1; break ;;
    unhealthy)
      log "docker-smoke: container reported unhealthy"
      docker inspect -f '{{json .State.Health}}' "$CONTAINER" 2>/dev/null || true
      docker logs "$CONTAINER" 2>&1 | tail -60 || true
      exit 1
      ;;
  esac
  case "$STATE" in
    exited|dead)
      log "docker-smoke: container exited before becoming healthy"
      docker logs "$CONTAINER" 2>&1 | tail -60 || true
      exit 1
      ;;
  esac
  sleep 1
done

if [ "$HEALTHY" != "1" ]; then
  log "docker-smoke: FAILED — health did not become healthy within ${HEALTH_TIMEOUT}s"
  docker inspect -f '{{json .State.Health}}' "$CONTAINER" 2>/dev/null || true
  docker logs "$CONTAINER" 2>&1 | tail -60 || true
  exit 1
fi
ok "docker health" "healthy" "-"

log "==> assert routes (HTTP 200 + text/html)"
ROUTES=(
  "/"
  "/tournament"
  "/kategori"
  "/peserta/tanding"
  "/undian/tanding"
  "/pertandingan/jadwal/tanding"
  "/tanding/gelanggang/1"
  "/seni/pool/1"
)
for path in "${ROUTES[@]}"; do
  RESPONSE="$(curl -sS -o /tmp/digisilat-smoke-body.$$ -w '%{http_code}|%{content_type}' --max-time 20 "${BASE_URL}${path}" 2>/dev/null || echo '000|')"
  CODE="${RESPONSE%%|*}"
  CTYPE="${RESPONSE#*|}"
  if [ "$CODE" = "200" ] && printf '%s' "$CTYPE" | grep -q '^text/html'; then
    ok "$path" "$CODE" "$CTYPE"
  else
    bad "$path" "${CODE:----}" "${CTYPE:----}"
  fi
done
rm -f "/tmp/digisilat-smoke-body.$$"

log "==> assert static asset"
RESPONSE="$(curl -sS -o /tmp/digisilat-smoke-css.$$ -w '%{http_code}|%{content_type}' --max-time 20 "${BASE_URL}/css/app.css" 2>/dev/null || echo '000|')"
CODE="${RESPONSE%%|*}"
CTYPE="${RESPONSE#*|}"
if [ "$CODE" = "200" ] && printf '%s' "$CTYPE" | grep -q '^text/css'; then
  ok "/css/app.css" "$CODE" "$CTYPE"
else
  bad "/css/app.css" "${CODE:----}" "${CTYPE:----}"
fi
rm -f "/tmp/digisilat-smoke-css.$$"

# Capture logs once: `docker logs | grep -q` can SIGPIPE under `set -o pipefail`.
CONTAINER_LOGS="$(docker logs "$CONTAINER" 2>&1 || true)"

log "==> assert the DB was imported into the volume on first boot"
case "$CONTAINER_LOGS" in
  *"[entrypoint]"*"importing seed"*)
    ok "first-boot seed import" "logged" "-" ;;
  *)
    # A KEEP=1 re-run may find the DB already there; report but do not fail then.
    LOG_LINE="$(grep -m1 '\[entrypoint\]' <<<"$CONTAINER_LOGS" || true)"
    if [ "$KEEP" = "1" ]; then
      ok "first-boot seed import" "skipped (KEEP=1)" "${LOG_LINE:-no entrypoint log}"
    else
      bad "first-boot seed import" "missing" "${LOG_LINE:-no entrypoint log}"
    fi ;;
esac

log "==> assert container logs contain no fatal errors"
if grep -Eiq '(unhandled error|fatal|Error: Missing required environment variable)' <<<"$CONTAINER_LOGS"; then
  bad "container log scan" "error found" "$(grep -Ei '(unhandled error|fatal|Missing required)' <<<"$CONTAINER_LOGS" | head -1)"
else
  ok "container log scan" "clean" "-"
fi

log ""
log "ROUTE                                STATUS CONTENT-TYPE                   RESULT"
log "---------------------------------------------------------------------------------------"
for row in "${ROWS[@]}"; do log "$row"; done
log "---------------------------------------------------------------------------------------"
log "docker-smoke: ${PASS} passed, ${FAIL} failed (image: $IMAGE)"

if [ "$FAIL" -ne 0 ]; then
  log "==> container logs (tail)"
  docker logs "$CONTAINER" 2>&1 | tail -60 || true
  exit 1
fi

if [ "$KEEP" = "1" ]; then
  log "==> KEEP=1: leaving $CONTAINER running on $BASE_URL (volume $VOLUME kept)"
else
  log "==> stopping container and removing volume"
  cleanup
  trap - EXIT INT TERM
fi
exit 0
