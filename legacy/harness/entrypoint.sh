#!/usr/bin/env bash
#
# Container entrypoint for the legacy DigiSilat oracle.
#
# 1. materialises a THROWAWAY copy of the baked app in /work (src + seeded DB)
# 2. runs pending migrations against that copy, so the oracle matches the
#    migration set in database/migrations/ (the committed DB is one migration
#    behind: undian.is_locked from 1624810777842_kunci_undian_schema is absent)
# 3. boots the real legacy HTTP server on port 3333
#
# The committed database at /app/legacy/database/digisilat.sqlite is never written to;
# every `docker run` starts from the pristine image.
set -euo pipefail

: "${APP_KEY:?APP_KEY env var is required (the repo .env has APP_KEY= empty; Adonis calls Env.getOrFail('APP_KEY'))}"

export HOST="${HOST:-0.0.0.0}"
export PORT="${PORT:-3333}"
export NODE_ENV="${NODE_ENV:-development}"
export CACHE_VIEWS="${CACHE_VIEWS:-false}"
export DB_CONNECTION="${DB_CONNECTION:-sqlite}"

/harness/prepare-app.sh

echo "[harness] node $(node -v) / npm $(npm -v)"
echo "[harness] committed db sha256=$(sha256sum /app/legacy/database/digisilat.sqlite | cut -d' ' -f1)"

cd /work/legacy
echo "[harness] applying pending migrations to the throwaway DB"
node ace migration:run
echo "[harness] migrated db sha256=$(sha256sum /work/legacy/database/digisilat.sqlite | cut -d' ' -f1)"
echo "[harness] app key length=${#APP_KEY}"

# Exec keeps the server as PID 1 so `docker stop` delivers SIGTERM to it.
exec node server.js
