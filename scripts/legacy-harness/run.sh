#!/usr/bin/env bash
#
# run.sh - build and start the LEGACY DigiSilat app (AdonisJS 4.1, Node 14)
#          as a reproducible oracle for golden-fixture capture.
#
# The repo working tree is never modified and no node_modules is written into
# it: a clean copy of the repository is staged under .legacy-harness/buildroot,
# dependencies are installed inside a Docker image, and the server runs in a
# container against a throwaway copy of the SQLite database.
#
# Usage:
#   scripts/legacy-harness/run.sh                 # build if needed + start
#   scripts/legacy-harness/run.sh --build-only    # stage + build image only
#   scripts/legacy-harness/run.sh --rebuild       # docker build --no-cache
#   scripts/legacy-harness/run.sh --stop          # stop and remove container
#   scripts/legacy-harness/run.sh --logs          # tail container logs
#   scripts/legacy-harness/run.sh --status        # print status
#
# Environment overrides:
#   LEGACY_PORT       host port published for the app      (default 13333)
#   LEGACY_IMAGE      docker image tag                     (default digisilat-legacy:node14)
#   LEGACY_CONTAINER  container name                       (default digisilat-legacy-harness)
#   LEGACY_APP_KEY    Adonis APP_KEY, 16/32 chars          (default fixed non-secret dev key)
#   LEGACY_WAIT       seconds to wait for the app to boot  (default 60)
#
# Exit codes: 0 success, 1 build/boot failure, 2 bad usage, 3 missing tool.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

STATE_DIR="$REPO_ROOT/.legacy-harness"
BUILDROOT="$STATE_DIR/buildroot"
IMAGE="${LEGACY_IMAGE:-digisilat-legacy:node14}"
CONTAINER="${LEGACY_CONTAINER:-digisilat-legacy-harness}"
HOST_PORT="${LEGACY_PORT:-13333}"
APP_KEY="${LEGACY_APP_KEY:-0123456789abcdef0123456789abcdef}"
WAIT_SECONDS="${LEGACY_WAIT:-60}"
BASE_URL="http://127.0.0.1:${HOST_PORT}"

DO_BUILD=1
DO_START=1
BUILD_ARGS=()

log()  { printf '[legacy-harness] %s\n' "$*" >&2; }
fail() { printf '[legacy-harness] ERROR: %s\n' "$*" >&2; exit 1; }

usage() { sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//'; }

while [ $# -gt 0 ]; do
  case "$1" in
    --rebuild)    BUILD_ARGS+=(--no-cache) ;;
    --build-only) DO_START=0 ;;
    --no-build)   DO_BUILD=0 ;;
    --stop)
      docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
      log "stopped/removed container $CONTAINER"
      exit 0 ;;
    --logs)   docker logs "$CONTAINER" 2>&1; exit $? ;;
    --status)
      docker ps -a --filter "name=^/${CONTAINER}$" --format '{{.Names}}\t{{.Status}}\t{{.Ports}}'
      exit 0 ;;
    -h|--help) usage; exit 0 ;;
    *) fail "unknown argument: $1 (try --help)" ;;
  esac
  shift
done

command -v docker >/dev/null 2>&1 || { log "docker not found"; exit 3; }
command -v rsync  >/dev/null 2>&1 || { log "rsync not found";  exit 3; }

stage_buildroot() {
  log "staging clean repo copy -> $BUILDROOT"
  mkdir -p "$STATE_DIR"
  # .legacy-harness is excluded because the destination lives inside the source.
  rsync -a --delete \
    --exclude='.git' \
    --exclude='node_modules' \
    --exclude='.legacy-harness' \
    --exclude='.idea' \
    --exclude='fixtures' \
    --exclude='docs' \
    "$REPO_ROOT"/ "$BUILDROOT"/
  # Never ship a node_modules that may have leaked into the working tree.
  rm -rf "$BUILDROOT/node_modules"
}

build_image() {
  local buildroot_dockerfile="$SCRIPT_DIR/Dockerfile"
  [ -f "$buildroot_dockerfile" ] || fail "missing $buildroot_dockerfile"
  log "docker build -t $IMAGE (context $BUILDROOT)"
  docker build ${BUILD_ARGS[@]+"${BUILD_ARGS[@]}"} \
    -f "$buildroot_dockerfile" \
    -t "$IMAGE" \
    "$BUILDROOT"
}

wait_for_app() {
  local deadline=$((SECONDS + WAIT_SECONDS))
  log "waiting for $BASE_URL/ (timeout ${WAIT_SECONDS}s)"
  while [ "$SECONDS" -lt "$deadline" ]; do
    if ! docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null | grep -q true; then
      log "container exited while waiting"
      docker logs "$CONTAINER" 2>&1 | tail -40 >&2 || true
      return 1
    fi
    local code
    code="$(curl -s -o /dev/null -m 2 -w '%{http_code}' "$BASE_URL/" 2>/dev/null || true)"
    if [ "$code" = "200" ]; then
      log "app is up: $BASE_URL/ -> 200"
      docker exec "$CONTAINER" node -v 2>/dev/null | sed 's/^/[legacy-harness] container node /'
      return 0
    fi
    sleep 1
  done
  log "timed out after ${WAIT_SECONDS}s; last logs:"
  docker logs "$CONTAINER" 2>&1 | tail -60 >&2 || true
  return 1
}

if [ "$DO_BUILD" = 1 ]; then
  stage_buildroot
  build_image
fi

if [ "$DO_START" = 0 ]; then
  log "build-only requested; image $IMAGE is ready"
  exit 0
fi

mkdir -p "$REPO_ROOT/fixtures/legacy"

docker rm -f "$CONTAINER" >/dev/null 2>&1 || true

log "starting $CONTAINER ($IMAGE) on $BASE_URL"
docker run -d \
  --name "$CONTAINER" \
  -p "127.0.0.1:${HOST_PORT}:3333" \
  -e "APP_KEY=$APP_KEY" \
  -e NODE_ENV=development \
  -e CACHE_VIEWS=false \
  -v "$SCRIPT_DIR:/harness:ro" \
  -v "$REPO_ROOT/fixtures/legacy:/out" \
  "$IMAGE" >/dev/null

if ! wait_for_app; then
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  fail "app did not become healthy"
fi

log "container $CONTAINER is running (database is a throwaway copy in /work)"
