#!/usr/bin/env bash
#
# capture.sh - regenerate ALL golden fixtures from the legacy app.
#
#   scripts/legacy-harness/capture.sh              # build if needed, fresh container, capture
#   scripts/legacy-harness/capture.sh --rebuild    # force docker build --no-cache
#
# What it does (idempotent; every run starts from a pristine image + DB):
#   1. run.sh stages a clean repo copy, builds the Node 14 image and starts a
#      container whose SQLite DB is a throwaway copy of database/digisilat.sqlite
#   2. capture-routes.js  -> fixtures/legacy/http/<slug>/{body.html,meta.json}
#   3. capture-sockets.js -> fixtures/legacy/socket/<scenario>.json
#   4. capture-services.js-> fixtures/legacy/services/<name>.json
#   5. seed-db.sh         -> fixtures/legacy/db/ (seed DB copy + schema + rows)
#   6. capture-meta.js    -> fixtures/legacy/meta.json
#
# NOTE: capture-sockets mutates the throwaway DB (kontrol-ronde/input-skor).
# Routes and services are captured against the pristine seed; sockets run last
# among the fixtures, and the whole container is discarded afterwards.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
FIXTURES="$REPO_ROOT/fixtures/legacy"
CONTAINER="${LEGACY_CONTAINER:-digisilat-legacy-harness}"
IMAGE="${LEGACY_IMAGE:-digisilat-legacy:node14}"

log() { printf '[capture] %s\n' "$*" >&2; }

# 1. Build (if needed) + start a fresh container. Extra args are forwarded.
"$SCRIPT_DIR/run.sh" "$@"

GIT_SHA="$(git -C "$REPO_ROOT" rev-parse HEAD 2>/dev/null || true)"
GIT_BRANCH="$(git -C "$REPO_ROOT" rev-parse --abbrev-ref HEAD 2>/dev/null || true)"
GIT_DIRTY=0
if [ -n "$(git -C "$REPO_ROOT" status --porcelain 2>/dev/null || true)" ]; then GIT_DIRTY=1; fi

# 2. Rendered HTML pages.
log 'capturing HTTP routes'
docker exec "$CONTAINER" node /harness/capture-routes.js /out

# 3. socket.io events (against the throwaway DB).
log 'capturing socket.io events'
docker exec -w /work/legacy "$CONTAINER" node /harness/capture-sockets.js /out

# 4. Direct service calls, no HTTP (uses a private DB copy).
log 'capturing service-layer JSON'
docker exec -w /work/legacy "$CONTAINER" node /harness/capture-services.js /out

# 5. Seed DB fixture for the test suite. Runs before metadata because
#    meta.json records the seed hash.
log 'writing seed DB fixture'
"$SCRIPT_DIR/seed-db.sh"

# 6. Provenance.
log 'writing metadata'
docker exec \
  -e "GIT_SHA=$GIT_SHA" \
  -e "GIT_BRANCH=$GIT_BRANCH" \
  -e "GIT_DIRTY=$GIT_DIRTY" \
  -e "LEGACY_IMAGE=$IMAGE" \
  "$CONTAINER" node /harness/capture-meta.js /out

log 'fixtures:'
find "$FIXTURES" -type f | sed "s|$REPO_ROOT/||" | sort | sed 's/^/  /'
log 'done'
