# DigiSilat (Bun rewrite) — production image.
#
#   docker build -t digisilat-bun:test .
#   docker run -d -p 3333:3333 -v digisilat-data:/app/data \
#     -e APP_KEY="$(openssl rand -hex 32)" digisilat-bun:test
#
# The image is self-contained: it ships the 124 KB golden seed at
# /app/seed/digisilat.seed.sqlite and the entrypoint imports it into the
# `data/` volume on first boot (see docker-entrypoint.sh below). Fixtures are
# NOT shipped — only that one seed file is copied out of the build context.
#
# PDF export needs Chromium. The default image is lean (no browser); build with
#   docker build --build-arg INSTALL_CHROMIUM=true -t digisilat-bun:pdf .
# to install Debian's `chromium` (puppeteer-core finds it on PATH). See
# docs/OPERATIONS.md §Chromium.

# ---------------------------------------------------------------------------
# Stage 1 — production dependencies from the committed lockfile
# ---------------------------------------------------------------------------
FROM oven/bun:1.4.5 AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# ---------------------------------------------------------------------------
# Stage 2 — React SPA build (web/dist, served at /app/ and cut-over URLs)
# ---------------------------------------------------------------------------
FROM oven/bun:1.4.5 AS web-build
WORKDIR /app
COPY web/package.json web/bun.lock ./web/
RUN cd web && bun install --frozen-lockfile
# The SPA imports the zod contracts via `@shared/*` (../shared from web/).
COPY shared ./shared
# shared/*.ts imports zod; reuse the production dependency layer.
COPY --from=deps /app/node_modules ./node_modules
COPY web ./web
RUN cd web && bun run build

# ---------------------------------------------------------------------------
# Stage 3 — runtime image
# ---------------------------------------------------------------------------
FROM oven/bun:1.4.5

WORKDIR /app

# Runtime defaults (the legacy app listened on 3333, Asia/Jakarta timestamps).
# APP_KEY is required by src/config.ts; this development value MUST be replaced
# in production (`-e APP_KEY=...`, 32+ random characters).
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3333 \
    TZ=Asia/Jakarta \
    DB_PATH=/app/data/digisilat.sqlite \
    APP_KEY=dev-only-docker-digisilat-replace-in-production-0123456789

# Optional browser for PDF export (src/exports/pdf.ts resolves `chromium` on
# PATH after CHROMIUM_PATH). Kept opt-in so the default image stays small.
ARG INSTALL_CHROMIUM=false
RUN if [ "$INSTALL_CHROMIUM" = "true" ]; then \
      apt-get update \
      && apt-get install -y --no-install-recommends chromium \
      && rm -rf /var/lib/apt/lists/*; \
    fi

# Production node_modules first (separate layer from the sources).
COPY --from=deps /app/node_modules ./node_modules

# The application (see .dockerignore for what never enters the image).
COPY package.json bun.lock tsconfig.json bunfig.toml drizzle.config.ts ./
COPY src ./src
COPY shared ./shared
COPY resources ./resources
COPY public ./public
COPY templates ./templates
COPY drizzle ./drizzle
# `shared/` is imported by the server/src API; `web/dist` is the built SPA.
COPY --from=web-build /app/web/dist ./web/dist

# Self-contained first boot: the committed golden seed, bundled as a seed copy.
COPY seed/digisilat.seed.sqlite ./seed/digisilat.seed.sqlite

# The checkout may contain 0600 files; the non-root `bun` user must be able to
# read the app, assets and dependencies. Directories get +x only where needed.
RUN chmod -R a+rX /app/src /app/shared /app/resources /app/public /app/templates /app/drizzle /app/seed /app/web/dist /app/node_modules \
 && chmod a+r /app/package.json /app/bun.lock /app/tsconfig.json /app/bunfig.toml /app/drizzle.config.ts

# Entrypoint: import the bundled seed into the data volume when DB_PATH is
# missing/empty, then exec CMD. Written inline so the repo stays within the
# documented file scope; keep it in sync with docs/OPERATIONS.md.
RUN printf '%s\n' \
      '#!/bin/sh' \
      'set -eu' \
      '' \
      'db_path="${DB_PATH:-/app/data/digisilat.sqlite}"' \
      '' \
      'if [ ! -s "$db_path" ]; then' \
      '  seed="${SEED_PATH:-}"' \
      '  if [ -z "$seed" ]; then' \
      '    for candidate in /app/seed/digisilat.seed.sqlite /app/seed/digisilat.sqlite; do' \
      '      if [ -f "$candidate" ]; then seed="$candidate"; break; fi' \
      '    done' \
      '  fi' \
      '  if [ -z "$seed" ] || [ ! -f "$seed" ]; then' \
      '    echo "[entrypoint] DB is missing at $db_path and no bundled seed was found." >&2' \
      '    echo "[entrypoint] Import one first: bun /app/src/db/import.ts --from <legacy.sqlite> --out $db_path" >&2' \
      '    echo "[entrypoint] Or mount a seeded DB at that path / set SEED_PATH to a legacy SQLite file." >&2' \
      '    exit 1' \
      '  fi' \
      '  echo "[entrypoint] $db_path is missing; importing seed $seed"' \
      '  bun /app/src/db/import.ts --from "$seed" --out "$db_path" --report "$(dirname "$db_path")/migration_report.json"' \
      'fi' \
      '' \
      'exec "$@"' \
      > /usr/local/bin/docker-entrypoint.sh \
 && chmod 0755 /usr/local/bin/docker-entrypoint.sh

# Writable runtime locations: the SQLite DB + WAL on the volume, generated
# exports, and user logo uploads. Everything else stays read-only for `bun`.
RUN mkdir -p /app/data /app/exported /app/public/uploads \
 && chown -R bun:bun /app/data /app/exported /app/public/uploads

USER bun

# Named volume recommended: `-v digisilat-data:/app/data` (contains the SQLite
# DB, its -wal/-shm sidecars and migration_report.json).
VOLUME ["/app/data"]

EXPOSE 3333

# Health = the app answers GET / (any 2xx/3xx). Uses Bun (no curl in the image)
# and the runtime PORT so a remapped container still reports correctly.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD bun -e "const port = process.env.PORT || '3333'; const res = await fetch('http://127.0.0.1:' + port + '/'); if (!res.ok) process.exit(1)"

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["bun", "src/server.ts"]
