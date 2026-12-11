# Operations guide — DigiSilat (Bun rewrite)

Practical runbook for deploying and operating the app: layout, environment,
first boot, database backup/restore, import, migrations/upgrades, logging,
health, uploads/exports and PDF/Chromium. For the security posture see
[`SECURITY.md`](SECURITY.md); for the architecture see
[`REWRITE_PLAN.md`](REWRITE_PLAN.md).

---

## 1. Runtime layout

| Path | Contents | Writable? |
|---|---|---|
| `DB_PATH` (default `data/digisilat.sqlite`, Docker `/app/data/digisilat.sqlite`) | SQLite DB + `-wal`/`-shm` sidecars | yes |
| `<dir of DB_PATH>/migration_report.json` | importer report (counts, dropped rows, normalisations, checks) | yes |
| `exported/` | generated XLSX/DOCX/PDF, served by `/file/download` | yes |
| `public/uploads/` | uploaded tournament logos, served at `/uploads/*` | yes |
| `resources/views/`, `templates/`, `public/` (rest), `drizzle/`, `src/` | frozen UI, export templates, migrations, code | read-only |

One process, one SQLite connection pool (one `bun:sqlite` handle) with
`journal_mode = WAL`, `foreign_keys = ON`, `busy_timeout = 5000`
(`src/db/client.ts`). Do not run two app processes against the same DB file.

In Docker the image runs as **UID/GID 1000 (`bun`)**. A named volume mounted at
`/app/data` is initialised from the image, so ownership is already correct. A
host bind mount must be `chown 1000:1000` (or run with `--user $(id -u):$(id -g)`).

Uploads and exports are **inside the container filesystem** by default. To keep
them across container replacement, mount them too:

```bash
docker run -d --name digisilat \
  -p 3333:3333 -e APP_KEY="$(openssl rand -hex 32)" \
  -v digisilat-data:/app/data \
  -v digisilat-uploads:/app/public/uploads \
  -v digisilat-exports:/app/exported \
  digisilat-bun:test
```

---

## 2. Environment variables

| Variable | Default (Docker) | Notes |
|---|---|---|
| `APP_KEY` | dev default in image | **Required.** HMAC key for the signed CSRF cookie and the realtime v2 capability tokens. Use 32+ random characters; changing it invalidates cookies and live-screen tokens (screens simply mint a new token / get a new CSRF token). |
| `HOST` | `0.0.0.0` | Bind address. |
| `PORT` | `3333` | HTTP port inside the container; publish with `-p`. |
| `DB_PATH` | `/app/data/digisilat.sqlite` | Absolute path strongly recommended in containers. |
| `NODE_ENV` | `production` (image) | Use `production` in deployments. |
| `TZ` | `Asia/Jakarta` | Timestamps are written/rendered as `YYYY-MM-DD HH:mm:ss` in this zone. Keep it. |
| `CHROMIUM_PATH` | auto-detect | Optional explicit Chromium/Chrome binary for PDF export. |
| `SEED_PATH` | `/app/seed/digisilat.seed.sqlite` | Legacy SQLite used by the entrypoint when `DB_PATH` is missing. |
| `APP_BASIC_AUTH` | empty | Optional Basic Auth gate (`user:pass`); disabled when empty. |

The app validates `APP_KEY` at startup and exits with a clear error when missing.

---

## 3. First boot, seed and import

### Local development

```bash
bun install
cp .env.example .env          # set APP_KEY
bun run db:seed               # create data/digisilat.sqlite from the golden seed
bun run dev
```

`db:seed` refuses to overwrite an existing DB unless `--force` (or use
`bun run db:reset`). The seed is the committed
`seed/digisilat.seed.sqlite` (26 legacy migrations applied).

### Docker first boot

The image ships the seed at `/app/seed/digisilat.seed.sqlite`. On start, the
entrypoint (`/usr/local/bin/docker-entrypoint.sh`) does:

1. if `$DB_PATH` is missing or empty:
2. use `$SEED_PATH` when set, else `/app/seed/digisilat.seed.sqlite`, else
   `/app/seed/digisilat.sqlite`;
3. run `bun src/db/import.ts --from <seed> --out "$DB_PATH" --report <dir>/migration_report.json`;
4. `exec` the container command (`bun src/server.ts`).

The importer creates the schema at the latest revision; on every later start the
server applies any pending migrations at boot (§5) before accepting requests.

If no seed exists and the DB is missing, the container exits with instructions.
To start from a real legacy database instead, import it before/at deploy time:

```bash
# option A: import on the host, mount the finished DB
bun run db:import --from legacy/database/digisilat.sqlite --out ./data/digisilat.sqlite
docker run ... -v "$PWD/data:/app/data" digisilat-bun:test

# option B: let the entrypoint import a mounted legacy DB
docker run ... -v "$PWD/legacy/database:/seed:ro" \
  -e SEED_PATH=/seed/digisilat.sqlite digisilat-bun:test
```

### Import from legacy data

```bash
bun run db:import --from legacy/database/digisilat.sqlite \
  --out data/digisilat.sqlite --report data/migration_report.json
```

The importer **recreates the target database from scratch** (it deletes/recreates
the file and its `-wal`/`-shm`); never point it at a live database. Run imports
during downtime and keep the previous DB as a backup.

The report (`migration_report.json`) records:

- source/target file and per-table row counts (with deltas and reasons);
- the 9 documented dropped rows (table, id, reason);
- neutralised references (e.g. `kontingen#5.tournament_id` → NULL);
- every enum/boolean normalisation (`from` → `to`, raw labels preserved);
- extracted score-row counts per match;
- `PRAGMA foreign_key_check` (must be empty) and `PRAGMA integrity_check` (must
  be `ok`) — the command exits non-zero otherwise.

Re-importing is deterministic: row ids, timestamps and the `settings` export
templates are preserved. After an import, run the DB parity check:
`bun scripts/verify/db-parity.ts --db data/digisilat.sqlite` (expects the
documented cleanup deltas as skips).

---

## 4. Backups and restore

### What to back up

- the SQLite DB (`DB_PATH`), its `-wal`/`-shm` only together with a cold copy;
- `public/uploads/` (user logos) and `exported/` if old downloads must survive;
- the deployment secrets (`APP_KEY`) — without it cookies reset only, the DB is
  unaffected; keep it in the secret store anyway.

### Consistent hot backup (app can stay up)

`VACUUM INTO` produces a consistent, already-checkpointed single file:

```bash
mkdir -p backups
DB_PATH=data/digisilat.sqlite \
OUT="backups/digisilat-$(date +%Y%m%d-%H%M%S).sqlite" \
bun -e "import { Database } from 'bun:sqlite'; const db = new Database(process.env.DB_PATH, { readonly: true }); db.exec('VACUUM INTO ' + JSON.stringify(process.env.OUT));"
```

Verify it:

```bash
bun -e "import { Database } from 'bun:sqlite'; const db = new Database('backups/<file>.sqlite', { readonly: true }); console.log(db.query('PRAGMA integrity_check').get());"
```

In Docker (hot backup written into the volume, then copied out):

```bash
docker exec -u bun digisilat bun -e \
  "import { Database } from 'bun:sqlite'; const db = new Database(process.env.DB_PATH, { readonly: true }); db.exec('VACUUM INTO ' + JSON.stringify('/app/data/backup-' + Date.now() + '.sqlite'));"
docker cp digisilat:/app/data/backup-<timestamp>.sqlite ./backup.sqlite
```

### Cold backup (brief downtime)

Stop the app and either snapshot the WAL with `VACUUM INTO` (single consistent
file, preferred), or copy **all three** DB files together:

```bash
docker stop digisilat

# preferred: WAL-aware single-file snapshot while stopped
docker run --rm --volumes-from digisilat --entrypoint bun digisilat-bun:test \
  -e "import { Database } from 'bun:sqlite'; const db = new Database(process.env.DB_PATH, { readonly: true }); db.exec('VACUUM INTO ' + JSON.stringify('/app/data/backup.sqlite'));"
docker cp digisilat:/app/data/backup.sqlite ./backup.sqlite
docker cp digisilat:/app/data/migration_report.json ./backup-report.json   # optional

# alternative: copy the DB *and* its sidecars (never the main file alone)
docker cp digisilat:/app/data/digisilat.sqlite     ./digisilat.sqlite
docker cp digisilat:/app/data/digisilat.sqlite-wal ./digisilat.sqlite-wal
docker cp digisilat:/app/data/digisilat.sqlite-shm ./digisilat.sqlite-shm

docker start digisilat
```

Never copy a live DB without its `-wal` (committed frames may only exist there).
The app's SIGTERM handler stops the listener and exits the process; it does not
run an explicit `wal_checkpoint`, so a main-file-only copy can lose recent
writes. Use `VACUUM INTO`, or stop and copy all three files.

### Restore

Always restore with the app **stopped**, and remove the stale `-wal`/`-shm`
sidecars before restarting (SQLite would otherwise keep reading the old WAL).

```bash
docker stop digisilat

# safety copy of the current DB, then stage the backup inside the container
docker cp digisilat:/app/data/digisilat.sqlite ./current-before-restore.sqlite
docker cp backup.sqlite digisilat:/app/data/digisilat.sqlite

# clear the old WAL sidecars and make the file writable by the app user
# (uses the app image and the stopped container's volume; no extra image needed)
docker run --rm --volumes-from digisilat -u 0 --entrypoint sh digisilat-bun:<tag> -c \
  'rm -f /app/data/digisilat.sqlite-wal /app/data/digisilat.sqlite-shm && chown 1000:1000 /app/data/digisilat.sqlite'

docker start digisilat

# apply any migrations newer than the backup (image tag must match the schema)
docker exec -u bun digisilat bun src/db/migrate.ts
```

The example above restores a `VACUUM INTO` single-file snapshot (sidecars are
removed). If your backup is a three-file cold copy, restore **all three** files
instead and do not delete the WAL until the restored DB has been opened and
checkpointed.

For a host-path mount, do the same operations directly: stop the app, replace
`data/digisilat.sqlite`, delete `data/digisilat.sqlite-wal`/`-shm`, start the app,
then run `bun run db:migrate`. Restoring an older backup with a newer image is
supported only because migrations are additive; keep the matching image tag for
rollbacks.

WAL notes: WAL is enabled for concurrent reads; `-wal`/`-shm` are normal. A
checkpoint (`PRAGMA wal_checkpoint(TRUNCATE)`) folds the WAL into the main file;
`VACUUM INTO` does this implicitly for the snapshot. Deleting `-wal`/`-shm` while
the app is stopped after a clean shutdown is safe; never delete them while the
app is running.

---

## 5. Migrations and upgrades

Schema migrations live in `drizzle/` and are tracked by `__drizzle_migrations`.

```bash
# local
bun run db:migrate

# container (run before starting the new image)
docker exec -u bun digisilat bun src/db/migrate.ts
```

### Boot migrations (automatic)

`bun src/server.ts` applies pending Drizzle migrations **at startup**, before
loading handlers and accepting requests (`startServer()` calls `openDb()` then
`runMigrations(db())`). The runner is idempotent (Drizzle's ledger), and the
changes are additive, so starting a newer image against an existing `data/`
volume upgrades the schema automatically — including a bare `bun src/server.ts`
run outside Docker. A migration failure aborts boot (the process exits with the
error), which is preferable to serving against a half-migrated DB.

`bun run db:migrate` / `docker exec … bun src/db/migrate.ts` remain useful for
pre-flighting an upgrade, inspecting the ledger, or booting the app through a
wrapper that does not go through `src/server.ts`.

### Realtime v2 token endpoint

React live screens fetch a capability token before opening the `/live` Socket.IO
namespace:

```
GET /api/v2/live/token?type=tanding&matchId=13&role=juri&judgeNo=3
→ 200 { "data": { "token": "…", "expiresAt": 1797000000,
                  "claims": { "matchId": 13, "type": "tanding",
                              "role": "juri", "judgeNo": 3 } } }
```

- `type` is `tanding`, `tunggal`, `ganda`, `regu` or `seni` (operator page);
  `role` is `admin`, `dewan`, `juri`, `timer` or `display`; `judgeNo` (1–5) is
  required for `juri`.
- The token is HMAC-SHA256-signed with `APP_KEY`, valid for 8 h, and bound to
  the match/type/role/judge. It is a **capability, not authentication** — see
  `docs/SECURITY.md`.
- `400 INVALID_PAYLOAD` for a bad/missing query parameter, `404 UNKNOWN_MATCH`
  when the row does not exist. No extra configuration is needed beyond
  `APP_KEY`; the app itself fetches and refreshes tokens, so operators do not
  call this endpoint by hand.
- If token minting fails, the live screen shows a realtime error banner and
  stays offline (it does not fall back to an unauthenticated connection).

Upgrade procedure:

1. Take a backup (cold or `VACUUM INTO`).
2. Stop the old container.
3. Pull/build the new image (`docker build -t digisilat-bun:<version> .`).
4. Start the new image against the **same** `data/` volume (the entrypoint only
   imports when the DB is missing, so an existing DB is left alone). Boot then
   applies any pending Drizzle migrations automatically.
5. Migrations are applied on boot; run `bun src/db/migrate.ts` only if you want
   to pre-flight the schema change before starting the app (or if your wrapper
   bypasses `src/server.ts`).
6. Verify `GET /` and the versioned parity smoke
   (`IMAGE=digisilat-bun:<version> scripts/docker-smoke.sh` uses its own volume
   and is safe).
7. Keep the previous image tag for rollback.

Rollback: stop the container, restore the pre-upgrade backup (and its matching
image tag), start. There are no down-migrations — the backup is the rollback
path. Boot migrations are additive but never reversed, so rolling back to an
older image without restoring the matching backup is unsupported.

Imported legacy data and migrations are separate: `db:import` always recreates
the schema from `drizzle/`.

---

## 6. Logging and health

- **Logs**: the app writes to stdout/stderr via `console.log`/`console.error`
  (no log files, no rotation inside the app). Use `docker logs -f digisilat` or
  the platform log collector. Unhandled request errors are logged with a stack
  trace server-side; clients get a minimal HTML error page.
- **Useful lines**: `DigiSilat (Bun) listening on …`, `[handlers] loaded N
  module(s)`, `[http] unhandled error`, `[tournament] cannot read active
  tournament: …`, `[realtime] …`, `[entrypoint] … importing seed`.
- **Health endpoint**: `GET /` (2xx). The Docker `HEALTHCHECK` runs every 30 s
  with a 30 s start period and 3 retries, using Bun (no curl in the image):

  ```bash
  docker inspect --format '{{.State.Health.Status}}' digisilat
  docker inspect --format '{{json .State.Health}}' digisilat | jq
  ```

- **Smoke test**: `scripts/docker-smoke.sh` builds the image, runs it on a fresh
  named volume + ephemeral port, waits for health, asserts the 8 key routes and
  `/css/app.css`, checks the first-boot import log and cleans up. `KEEP=1` keeps
  the container/volume for debugging.

---

## 7. Uploads, exports and retention

- Uploads go to `public/uploads/` as `<12-char-uuid>-<original name>`, max 10 MB,
  MIME category `image/*` (legacy contract). The DB stores `/uploads/<file>`.
  Mount/persist the directory; back it up together with the DB.
- Exports are written to `exported/` with legacy filenames
  (`Bagan-<tournament>-<class>-<YYYYMMDDHHmmss>.xlsx`,
  `jadwal-tanding-<epoch>.docx`, …). `GET /file/download?filename=…` can fetch
  only files in `exported/` and `public/uploads/`. There is no retention policy:
  prune old files on a schedule (or mount a dedicated volume with a size limit).
- Both directories are writable by the container user and should not be
  world-readable on the host.

---

## 8. PDF export and Chromium

PDF export (`POST /pertandingan/export-pdf`, and the print buttons on dewan/display)
renders a same-origin URL with headless Chromium via `puppeteer-core`.

- The default image is **lean** (no browser): XLSX/DOCX work, PDF fails with a
  clear "Chromium not found" error.
- Build with Chromium: `docker build --build-arg INSTALL_CHROMIUM=true -t
  digisilat-bun:pdf .` (Debian `chromium`, resolved on `PATH`).
- Or point at a browser: `-e CHROMIUM_PATH=/usr/bin/chromium` (or
  `/usr/bin/google-chrome`); the resolver also checks Playwright's cache
  (`~/.cache/ms-playwright/chromium-*/chrome-linux64/chrome`) and
  `chromium`/`chromium-browser`/`google-chrome` on `PATH`.
- Shared libraries: a Chromium binary needs its `.so` set. If launch fails with
  a missing-library error, install the distro deps (the `chromium` package does
  this) or set `CHROMIUM_LIBS` to a directory containing them.
- Sandbox: the resolver initially launches normally and retries with
  `--no-sandbox --disable-setuid-sandbox` only if the host sandbox is unusable
  (rootless Docker is one such case).
- Timeouts/cleanup: 30 s navigation timeout, browser always closed in `finally`.
  Each request launches its own browser; there is no queue yet (backlog item).
- The printed URL must be same-origin (`/…`); absolute URLs are rejected with
  `400` (SSRF fix).

---

## 9. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `Missing required environment variable APP_KEY` | Set `APP_KEY` (32+ random chars). |
| Container exits with "DB is missing … no bundled seed" | `DB_PATH` not mounted/imported and no seed at `SEED_PATH`. Import a legacy DB or remove the override. |
| `EACCES` writing the DB / uploads | Bind mount not writable by UID 1000; `chown 1000:1000` or use a named volume. |
| Health `unhealthy` but logs look fine | `/` returns 500/redirect: check DB path is present and readable; `docker logs`. |
| `SQLITE_BUSY` / locked | A second process uses the same file, or a long import/backup overlaps writes; keep single process, raise `busy_timeout` only if needed. |
| Scores/recaps look stale after an import | The app caches the active-tournament read-only connection; restart the app after replacing the DB. |
| PDF export 500 | Chromium missing/incompatible; see §8. |
| Timestamps off by hours | `TZ` not `Asia/Jakarta` in the runtime environment. |
| CSRF 403 on POST | Cookie lost/rotated (`APP_KEY` changed) or the form token stale; reload the page. |
| `/file/download` 404 for an old export | Files outside `exported/`/`public/uploads` are intentionally not served; regenerate or copy into `exported/`. |
