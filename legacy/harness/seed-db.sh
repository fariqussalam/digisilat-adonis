#!/usr/bin/env bash
#
# seed-db.sh - generate the seed DB fixture for rewrite tests.
#
#   legacy/harness/seed-db.sh
#
# The committed database/digisilat.sqlite is seeded but NOT fully migrated
# (undian.is_locked from 1624810777842_kunci_undian_schema is missing). The
# oracle therefore runs `node ace migration:run` on a throwaway copy, and this
# script snapshots that migrated copy:
#
#   seed/digisilat.seed.sqlite                     migrated, ready for tests (runtime copy)
#   legacy/fixtures/db/digisilat.seed.sqlite       captured copy (hash/provenance)
#   legacy/fixtures/db/digisilat.committed.sqlite  verbatim repo DB (provenance)
#   legacy/fixtures/db/schema.sql                  CREATE statements
#   legacy/fixtures/db/seed.json                   all rows as JSON
#   legacy/fixtures/db/meta.json                   hashes/counts/migrations
#
# Runs python3 inside the harness image, so the host needs only docker.
# Idempotent: every invocation rewrites legacy/fixtures/db/.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
FIXTURES="$REPO_ROOT/legacy/fixtures"
IMAGE="${LEGACY_IMAGE:-digisilat-legacy:node14}"
APP_KEY="${LEGACY_APP_KEY:-0123456789abcdef0123456789abcdef}"

log() { printf '[seed-db] %s\n' "$*" >&2; }

if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  log "image $IMAGE not found, building it first"
  "$SCRIPT_DIR/run.sh" --build-only
fi

mkdir -p "$FIXTURES/db"

docker run --rm \
  --entrypoint /bin/bash \
  -e "APP_KEY=$APP_KEY" \
  -e NODE_ENV=development \
  -v "$REPO_ROOT:/repo:ro" \
  -v "$FIXTURES:/out" \
  -v "$SCRIPT_DIR:/harness:ro" \
  "$IMAGE" -c '
    set -euo pipefail
    /harness/prepare-app.sh
    cd /work/legacy
    node ace migration:run
    python3 /harness/seed-db.py /work/legacy/database/digisilat.sqlite /out/db /app/legacy/database/digisilat.sqlite
  '

# The seed DB is a first-class input of the Bun app (Docker copies it on first
# boot), so keep it outside the capture tree; the rest of db/ stays provenance.
mkdir -p "$REPO_ROOT/seed"
cp "$FIXTURES/db/digisilat.seed.sqlite" "$REPO_ROOT/seed/digisilat.seed.sqlite"

log "seed ready: seed/digisilat.seed.sqlite (migrated; captured copy kept under legacy/fixtures/db/)"
