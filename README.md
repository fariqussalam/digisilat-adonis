# DigiSilat — Pencak Silat tournament management (Bun rewrite)

DigiSilat is a [Pencak Silat](https://en.wikipedia.org/wiki/Pencak_silat) tournament
management system: an admin CMS (tournaments → classes → participants → draws →
schedules → recaps) plus **live scoring screens** (`juri` / `dewan` / `timer` /
`display` / admin) for two disciplines:

- **Tanding** (fight): single-elimination brackets, 3 scoring rounds, 5 judges,
  winner announcement, medal recap.
- **Seni** (artistic: tunggal / ganda / regu): 5 judges, drop-high/drop-low
  aggregate, manual score publication, pool scheduling.

This repository is a **full rewrite of the legacy AdonisJS 4.1 app** on
**Bun 1.4 + TypeScript + Elysia + `bun:sqlite` + Drizzle + Socket.IO**
(`@socket.io/bun-engine`). The runtime is **React-only**: every page is a React 19
screen served from the Vite build (`web/dist`), reads come from the additive
`/api/v2/screens/*` JSON API, and writes still use the frozen legacy POST routes.
Live screens use **realtime v2** on the Socket.IO `/live` namespace: typed,
acknowledged, versioned mutations, role/match/judge capability tokens, a
server-authoritative timer and an outbox that survives reconnects
([`docs/REALTIME_V2.md`](docs/REALTIME_V2.md)). The frozen v1 `/socket.io/`
handlers and `${type}-${id}` rooms are still mounted for the parity fixture suite
and are deleted in Phase 7. URLs, form field names, redirect targets, JSON/socket
payloads and export file names are unchanged and are verified against committed
legacy fixtures. There is no Edge renderer and no jQuery/DataTables/select2 left
in the client.

Current parity gate (oracle = the untouched legacy app):

| suite | result |
|---|---|
| Service parity (10 captures incl. known-error probe) | **10/10** |
| Socket parity (6 recorded scenarios) | **6/6** |
| DB parity (imported DB vs golden seed) | **82/82** (+11 expected-cleanup skips) |
| `bun test` | **631 pass / 0 fail** (49 files) |

The realtime v2 chaos suite (`bun test tests/realtime/v2-chaos.test.ts`) is 11/11:
exactly-once reconnect, duplicate delivery, version-gap sync, timer drift, 10×10
concurrency, the client outbox against the real server, role/token boundaries and
a 1 000-event load smoke.

The HTTP-HTML and screenshot parity suites were removed together with the Edge
renderer: pages are React now, so byte-level HTML comparison no longer applies.

The legacy AdonisJS app lives under `legacy/` as the **oracle/reference only**;
its captured golden fixtures are under `legacy/fixtures/`. Nothing at the repo
root imports from either (its `public/`, `templates/` and `exported/` entries are
symlinks to the root trees).

---

## 1. Architecture

```
Bun 1.4 (TypeScript, strict)
├── Bun.serve (src/server.ts) ────────────────────────────────────────────┐
│   ├─ /socket.io/*  → socket.io 4.8 + @socket.io/bun-engine              │
│   │                  /live = realtime v2 (React, tokens + acks)         │
│   │                  /     = frozen v1 handlers (parity suite)          │
│   └─ everything    → ElysiaJS (src/app.ts)                              │
│                        ├─ static-first: public/ at legacy URLs (mime@1.4.1)
│                        ├─ form/multipart/JSON body parsing (20 MB)      │
│                        ├─ CSRF double-submit + signed cookie            │
│                        ├─ same-origin guard for state-changing GETs     │
│                        ├─ active-tournament middleware                  │
│                        ├─ /api/v2 — JSON screen/action API (zod DTOs)   │
│                        ├─ page GETs → web/dist React SPA (all by default)
│                        ├─ server-only GETs → downloads / prints / JSON  │
│                        ├─ 73-entry route manifest: 29 POST + 17 GETs    │
│                        │   mounted (27 page GETs belong to the SPA)     │
│                        └─ domain services (src/domain)                  │
└── bun:sqlite ── Drizzle ORM ── migrations (drizzle/) ── importer (src/db/import.ts)
```

Key components:

| Path | Role |
|---|---|
| `src/server.ts` | single `Bun.serve`; routes `/socket.io/*` to the realtime engine, everything else to Elysia |
| `src/app.ts` | request pipeline: static, body parser, CSRF, same-origin guards, `/api/v2`, SPA, server-side route dispatch, error pages |
| `src/routes/manifest.ts` | frozen 73-entry name/path table (provenance: legacy `start/routes.js`); only 29 POST + 17 server-only GETs are mounted |
| `src/http/` | context, cookies, CSRF, body parsing, guards, response/error pages, uploads |
| `src/static/` | `public/` + `public/uploads` serving with legacy content types, ETag/304, traversal/dotfile guards |
| `src/domain/` | tournament, kategori, peserta, undian, bracket, jadwal-tanding, jadwal-seni, tanding-live, seni-live, rekap, uploads |
| `src/domain/payloads/` | rebuilds the exact legacy `data-pertandingan` JSON from normalised rows (never from the stale blob) |
| `src/realtime/` | Socket.IO server: realtime v2 `/live` namespace in `src/realtime/v2/`, plus the frozen v1 handlers and `${type}-${pertandinganId}` rooms kept for the parity suite |
| `src/api/` | additive `/api/v2` JSON seam: CSRF bootstrap, action endpoints, one route module per area |
| `src/api/screens/` | per-page screen loaders — call the same domain functions as the handlers and return zod-validated DTOs |
| `shared/` | zod contracts shared by the server and the React SPA |
| `web/` | React 19 + Vite SPA (TanStack Router/Query, `react-data-table-component`, `socket.io-client`); builds to `web/dist` |
| `web/src/screens/` | one React screen per legacy page — admin CRUD, draw/jadwal/rekap, tanding/seni live |
| `web/src/layout/` | `AdminLayout`, `LiveAdminLayout`, `PertandinganLayout` — ports of the removed Edge shells |
| `web/src/components/` | `DataTable` (RDT wrapper), React bracket, modals/alerts |
| `web/src/lib/` | API client, CSRF/FormData mutation helpers, and the realtime v2 client core (`lib/live/v2`: token cache, socket, outbox, state reducer, `useLiveMatch`) |
| `src/db/` | Drizzle schema, client (WAL, FK on, busy_timeout), migrator, importer, seed, query helpers |
| `src/exports/` | XLSX bracket (exceljs), DOCX (easy-template-x), PDF (puppeteer-core + Chromium) |
| `public/` | static assets only (CSS, fonts, images, `template-bagan.json`) + `public/uploads` (runtime) |
| `templates/` | **frozen**: XLSX/DOCX print templates |
| `drizzle/` | generated SQL migrations |
| `seed/` | committed migrated seed DB (Docker first boot + test suite) |
| `legacy/fixtures/` | captured golden fixtures used by the parity suite |
| `legacy/harness/` | Docker oracle harness used to capture/regenerate fixtures |
| `legacy/samples/` | historic bracket exports, kept as reference output |
| `legacy/` | the legacy AdonisJS 4.1 app (oracle/reference only) |

Design decisions and accepted deviations are documented in
[`docs/REWRITE_PLAN.md`](docs/REWRITE_PLAN.md) (§2, §6). The eight subsystem
audits are in [`docs/audit/`](docs/audit/).

---

## 2. Quick start (local development)

Requirements: **Bun 1.4+** (built/tested with Bun 1.4.5). No Node.js, no database
server, no native build step.

```bash
# 1. install dependencies from the committed lockfile
bun install

# 2. environment: copy the template and set a real APP_KEY
cp .env.example .env
# APP_KEY must be a long random string; e.g.
#   sed -i "s/^APP_KEY=.*/APP_KEY=$(openssl rand -hex 32)/" .env

# 3. create data/digisilat.sqlite from the committed golden seed
bun run db:seed

# 4. start the dev server (watch mode) — http://localhost:3333
bun run dev
```

`bun run start` runs the server without watch mode (production-style).
The process binds `HOST`/`PORT` (defaults `0.0.0.0:3333`), and Bun loads `.env`
automatically. Opening `/` with no active tournament works; most admin pages
then redirect to `/tournament`.

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `APP_KEY` | **required** | HMAC key for the signed CSRF cookie. Boot fails without it. |
| `HOST` | `0.0.0.0` | Listen address (LAN scoring tablets need `0.0.0.0`). |
| `PORT` | `3333` | HTTP port (legacy default). |
| `DB_PATH` | `data/digisilat.sqlite` | SQLite file (relative to the repo root or absolute). |
| `NODE_ENV` | `development` | `production` disables development-only diagnostics. |
| `TZ` | system | Timestamps are stored/rendered as `YYYY-MM-DD HH:mm:ss` in **Asia/Jakarta**; set `TZ=Asia/Jakarta` (already the default in Docker). |
| `CHROMIUM_PATH` | auto | Chromium/Chrome binary for PDF export (falls back to Playwright's cache, then `chromium`/`google-chrome` on `PATH`). |
| `APP_BASIC_AUTH` | *(empty)* | Optional HTTP Basic Auth gate as `user:pass`. When set, every request must authenticate (the browser's native dialog; no UI change) and mismatches get `401` with `WWW-Authenticate`. Leave empty to keep legacy no-auth behaviour; put an authenticating reverse proxy in front for real RBAC (see `docs/SECURITY.md`). |
| `REACT_PAGES` | *(unset → all)* | Narrows SPA page ownership to specific areas (comma-separated keys, e.g. `tournament`). Unset = every page pattern is React; an explicit empty value disables SPA ownership (page URLs then 404 — the Edge rollback path is gone). See §2b. |

---

## 2b. React UI status: all pages cut over

Every page in the legacy inventory is a React screen now (admin CRUD,
draw/jadwal/rekap, and the tanding/seni live screens). The server no longer
renders pages and `resources/views`, `src/views` and `edge.js` are gone; the full
screen list and the porting notes live in
[`docs/REACT_FULL_MIGRATION.md`](docs/REACT_FULL_MIGRATION.md).

The runtime contract:

- **Page GETs → SPA.** `serveWebApp` answers every page URL with
  `web/dist/index.html`; TanStack Router owns the legacy paths. The build must
  exist: pages answer `503` with a build hint until `bun run web:build` has run.
- **Reads → `GET /api/v2/screens/*`.** Each screen loader calls the same domain
  functions as the old handler and returns a zod-validated `{data}` DTO.
- **Writes → the frozen POST routes.** React submits a native-shape `FormData`
  with the `_csrf` token, then follows the 302 or consumes the JSON answer.
- **Server-only GETs stay server routes**: `/file/download`, the
  `/pertandingan/cetak-*` prints, `/pertandingan/export-pdf`,
  `/pertandingan/get-nilai`, `/pertandingan/bracket-info`.
- Static CSS/fonts/images, `/template-bagan.json` and `/uploads` are still served
  from `public/` at their legacy URLs. The SPA calls the API and the CSS on the
  same origin (no CORS).

```bash
# once: install the SPA workspace
bun run web:install

# build the SPA (required before any page works)
bun run web:build

# normal server: all page URLs serve the React SPA
PORT=3333 bun run start
#   http://localhost:3333/tournament                        React tournament list
#   http://localhost:3333/app/                              SPA entry
#   http://localhost:3333/api/v2/screens/tournaments        JSON screen payload
#   http://localhost:3333/api/v2/csrf                       CSRF token bootstrap

# narrow ownership to one area (rollback/debug switch)
REACT_PAGES=tournament PORT=3333 bun run start

# explicit empty disables SPA page ownership (page URLs then 404)
REACT_PAGES= PORT=3333 bun run start
```

`REACT_PAGES` is unset by default, which means **all page patterns are React**;
the boot log prints `[web] React pages: all page patterns (default)`. An explicit
empty value is the kill switch for the SPA branch, but there is no Edge fallback
any more, so page URLs fall through to the router's 404 — only use it to debug
route dispatch.

### Troubleshooting: `/api/v2/csrf` returns 404

If the React page shows **"Gagal memuat token keamanan"** and the browser reports
`GET /api/v2/csrf 404`, the page is being served by something that is not the
current Bun app. The usual causes:

1. **Vite preview / a static server** is serving `web/dist` without a proxy and
   without the Bun app running. Run the Bun server (`bun run start`, default
   `:3333`) and open `http://localhost:3333/tournament`; `bun run web:dev` and
   `vite preview` proxy `/api`, `/css`, `/fonts` and `/img` to it
   (`DIGISILAT_ORIGIN` overrides the target).
2. **A stale `bun src/server.ts` process** started before the API/React code
   landed is still holding the port. Stop every old process and restart. The
   boot log must contain:

   ```
   [api] /api/v2 mounted (csrf + screens)
   [web] SPA dist ready
   [web] React pages: all page patterns (default)
   ```

Verify the server itself with:

```bash
curl -s http://localhost:3333/api/v2/csrf
# {"data":{"token":"..."}}
```

The page also renders the API error message under the failure text, so a wrong
origin shows the explicit `/api/v2` hint instead of a generic data error.

---

## 3. Importing a legacy database

The importer reads the legacy AdonisJS SQLite DB and writes a **cleaned, normalised**
Drizzle schema, preserving every surviving row id, timestamps and the two
`settings` export templates.

```bash
# from the committed legacy database
bun run db:import --from legacy/database/digisilat.sqlite

# or from the golden seed used by the test suite
bun run db:import --from seed/digisilat.seed.sqlite

# explicit target + report
bun run db:import --from legacy/database/digisilat.sqlite \
  --out data/digisilat.sqlite --report data/migration_report.json
```

Defaults: `--from seed/digisilat.seed.sqlite`,
`--out data/digisilat.sqlite`, `--report data/migration_report.json`.
The target is **recreated from scratch**; never point it at a live database.
Exit code is non-zero if `PRAGMA foreign_key_check` or `integrity_check` fails.

What the import does (details in `src/db/import.ts` and
[`docs/OPERATIONS.md`](docs/OPERATIONS.md#3-first-boot-seed-and-import)):

- drops the **9 documented dirty rows** (orphans/dangling references from the
  hard-deleted tournament `#3`), keeping the importer report as evidence;
- normalises statuses, `alasan_kemenangan` (canonical enum **plus** the original
  label in `alasan_kemenangan_label`), tanding/seni `jenis`, `undian.type`,
  booleans and `pemenang`;
- extracts the two legacy JSON score blobs into normalised
  `tanding_penilaian` / `seni_penilaian` rows;
- enforces the schema invariants (real FKs, CHECKs, indexes, at most one active
  tournament);
- writes `data/migration_report.json` with row counts, dropped rows,
  normalisations and integrity checks.

`bun run db:seed` is the importer with the golden-seed defaults; `bun run db:reset`
resets an existing DB (`db:seed --force`).

---

## 4. Scripts

| Script | Command | Purpose |
|---|---|---|
| `bun run dev` | `bun --watch src/server.ts` | Development server with reload. |
| `bun run start` | `bun src/server.ts` | Production start path. |
| `bun run test` | `bun test` | Unit/integration suite (631 tests: API, routes, realtime v1+v2, DB, scoring, exports). |
| `bun run test:e2e` | `bunx --bun playwright test` | Browser suite in `e2e/` (Flashwright, a faster Playwright fork). Needs `bun run web:build` first and Chromium once: `bunx --bun playwright install chromium`. Each test gets its own server and disposable database. Failure traces land in `test-results/`. |
| `bun run typecheck` | `tsc --noEmit` | Strict TypeScript check (app + verify scripts + tests). |
| `bun run web:install` | `cd web && bun install` | Install the React workspace dependencies. |
| `bun run web:build` | `cd web && bun run build` | Typecheck + Vite build into `web/dist` (required before pages are served). |
| `bun run web:dev` | `cd web && bun run dev` | Vite dev server on `:5173`; proxies `/api`, `/css`, `/fonts`, `/img` to the Bun app. |
| `bun run db:migrate` | `bun src/db/migrate.ts` | Apply Drizzle migrations to `DB_PATH`. |
| `bun run db:import` | `bun src/db/import.ts` | Import a legacy SQLite DB (see §3). |
| `bun run db:seed` | `bun src/db/seed.ts` | Create/reset `data/digisilat.sqlite` from the golden seed. |
| `bun run verify` | `bash scripts/verify.sh` | Parity gate (service/socket/DB). |
| `bun run legacy:run` | `bash legacy/harness/run.sh` | Boot the legacy oracle in Docker on `:13333`. |
| `bun run legacy:capture` | `bash legacy/harness/capture.sh` | Re-capture the golden fixtures from the oracle. |

Also available: `db:generate` (drizzle-kit), `db:reset`, `test:watch`.

---

## 5. Verification

Three parity suites compare the rewrite against the committed legacy fixtures
(service, socket, DB). The harness can also target the legacy app itself, which
proves the harness before the new app is judged. The former HTTP-HTML and
screenshot suites were removed together with the Edge renderer; page rendering is
covered by `bun test` (API/routes/static) and the Docker smoke test in §6.

```bash
# 0. fresh app DB (socket parity mutates match state)
bun run db:seed --force

# 1. legacy oracle on 127.0.0.1:13333 (Docker, node:14; uses a throwaway DB)
legacy/harness/run.sh --no-build

# 2. build + run the new app on :3000 (separate terminal)
bun run web:build
PORT=3000 bun run start

# 3. service + socket + DB parity
BASE_URL=http://127.0.0.1:3000 \
LEGACY_URL=http://127.0.0.1:13333 \
DB_PATH=data/digisilat.sqlite \
scripts/verify.sh

# 4. stop the oracle
legacy/harness/run.sh --stop
```

The harness self-test (oracle vs itself) must be 100% green:

```bash
scripts/verify.sh --legacy-url http://127.0.0.1:13333 --self-test
```

Notes:

- `--only service,socket,db` selects individual suites. `scripts/verify/README.md`
  documents every check, normalisation and accepted deviation. Per-suite JSON
  reports land in `scripts/verify/.artifacts/reports/`.
- The socket suite is stateful (`kontrol-ronde` → `input-skor`); run it against a
  freshly seeded DB. The suite script itself also accepts `--skip-mutating` for a
  read-only environment (see `scripts/verify/README.md`).
- The Docker smoke test (§6) builds the image and probes the React pages, the API
  and the static assets on a fresh volume.

---

## 6. Docker

The image is self-contained: it ships the 124 KB golden seed and imports it into
the `data/` volume on first boot, so a bare `docker run` serves a working app.

```bash
# build (default: lean image, no Chromium)
docker build -t digisilat-bun:test .

# run on a named volume; APP_KEY must be a real random secret
docker run -d --name digisilat \
  -p 3333:3333 \
  -e APP_KEY="$(openssl rand -hex 32)" \
  -v digisilat-data:/app/data \
  digisilat-bun:test

# logs / health
docker logs -f digisilat
docker inspect --format '{{.State.Health.Status}}' digisilat
curl -fsS http://127.0.0.1:3333/ >/dev/null && echo healthy
```

Behaviour:

- **Bun base image**: `oven/bun:1.4.5`; production dependencies installed with
  `bun install --frozen-lockfile --production` (the committed `bun.lock` is the
  only dependency source).
- **React SPA**: a separate build stage installs `web/bun.lock`, runs the Vite
  build and copies `web/dist` to `/app/web/dist`. Page GETs are served from that
  build by default (`REACT_PAGES` unset = all page patterns); the final image
  ships `web/dist`, not the `web/` source tree.
- **Non-root**: runs as the image's `bun` user (UID/GID 1000). `data/`,
  `exported/` and `public/uploads/` are writable; everything else is read-only.
- **First boot**: if `$DB_PATH` is missing/empty, the entrypoint runs
  `bun src/db/import.ts --from /app/seed/digisilat.seed.sqlite --out "$DB_PATH"`.
  A named volume is initialised with the image's ownership, so no `chown` is
  needed; for bind mounts, `chown 1000:1000` the host directory.
  To use your own legacy import instead, mount a seeded DB at `$DB_PATH` or set
  `SEED_PATH` to a legacy SQLite file. Set `SEED_PATH` only when the bundled seed
  must be overridden.
- **Volume**: mount `-v <name>:/app/data`; it holds the SQLite DB, its
  `-wal`/`-shm` sidecars and `migration_report.json`. Uploaded logos and generated
  exports live in `public/uploads/` and `exported/` inside the container — mount
  volumes there as well if they must survive container replacement (see
  `docs/OPERATIONS.md` §1).
- **Healthcheck**: `GET /` via Bun every 30 s (start period 30 s, 3 retries).
- **Environment**: `HOST=0.0.0.0`, `PORT=3333`, `DB_PATH=/app/data/digisilat.sqlite`,
  `TZ=Asia/Jakarta`, `NODE_ENV=production`, a development `APP_KEY` default that
  **must be overridden**; `REACT_PAGES` is unset (all pages React). The image does
  **not** ship `legacy/`, `tests/`, `scripts/`, `docs/`, `.git` or `node_modules`
  from the host.
- **PDF export**: the lean image has no browser. Build
  `docker build --build-arg INSTALL_CHROMIUM=true -t digisilat-bun:pdf .` to add
  Debian `chromium`; `src/exports/pdf.ts` resolves it on `PATH` (or set
  `CHROMIUM_PATH`). Without it, XLSX/DOCX exports work and PDF export returns a
  clear error.
- **Smoke test**: `scripts/docker-smoke.sh` builds the image, starts it on a fresh
  named volume with an ephemeral host port, waits for Docker health, asserts the
  key routes (`/`, `/tournament`, `/kategori`, `/peserta/tanding`, `/undian/tanding`,
  `/pertandingan/jadwal/tanding`, `/tanding/gelanggang/1`, `/seni/pool/1` +
  `/css/app.css`), and cleans up. It is idempotent; `KEEP=1` leaves the container
  running for inspection.

Backup, restore, migration, log and Chromium details: [`docs/OPERATIONS.md`](docs/OPERATIONS.md).
Security model and hardening backlog: [`docs/SECURITY.md`](docs/SECURITY.md).

---

## 7. Project layout

```
.
├── Dockerfile  .dockerignore  scripts/docker-smoke.sh
├── package.json  bun.lock  bunfig.toml  tsconfig.json  drizzle.config.ts
├── .env.example
├── src/                 Bun + TypeScript application (see §1)
├── web/                 React 19 + Vite SPA — screens/, layout/, components/, lib/
│   └── dist/            built SPA served for every page GET (gitignored build output)
├── public/              static assets (CSS/fonts/images, template-bagan.json) + uploads
├── templates/           frozen XLSX/DOCX print templates
├── drizzle/             Drizzle migrations
├── data/                runtime SQLite DB + migration report (gitignored)
├── exported/            runtime export output (gitignored content)
├── seed/                committed migrated seed DB (Docker first boot + tests)
├── legacy/              legacy AdonisJS 4.1 app — ORACLE/REFERENCE ONLY
│   ├── app|config|start|database|ace  legacy application source
│   ├── fixtures/        committed golden fixtures (service/socket/DB)
│   ├── harness/         Docker oracle harness (capture / verify)
│   ├── samples/         historic bracket exports (reference output)
│   └── public|resources|templates|exported  -> symlinks to the root trees
├── scripts/verify/      parity suites (service/socket/DB)
├── scripts/verify.sh    parity gate entry point
├── docs/                migration notes, rewrite plan, audits, ops/security docs
└── tests/               bun test suites
```

Frozen trees (`public/`, `templates/`, `legacy/fixtures/`, `legacy/`) must never
be edited by application work; `git status --porcelain` on them must stay empty.
The Edge templates (`resources/views/`) no longer exist; `web/` is the UI source
of truth.

---

## 8. Deviations from legacy

The UI on the happy path is unchanged. The rewrite deliberately fixes the
following legacy behaviours (each is covered by tests and/or an accepted-deviation
note in the parity reports; see `docs/REWRITE_PLAN.md` §6 and
`scripts/verify/README.md`).

**Security hardening**

- `GET /file/download` is restricted to `exported/` (`*.xlsx|*.docx|*.pdf`) and
  `public/uploads/` by basename — legacy streamed **any** file on disk.
- PDF export's `printed_url` is accepted only as a same-origin path — legacy
  loaded any user-supplied absolute URL (SSRF).
- The winner-announcement redirect (`pengumuman-pemenang-baru`) accepts only
  relative same-origin paths, else `/` — legacy allowed an open redirect.

**Data-integrity fixes**

- Concurrent judge scoring no longer loses entries: scores are normalised rows
  written in SQLite transactions (`tanding_penilaian` / `seni_penilaian`) instead
  of a read-modify-write JSON blob.
- Socket broadcasts target the match id carried in the **payload**
  (`roomForPayload`), and `refresh-pertandingan` matches room names exactly —
  legacy emitted to the connection's room and substring-matched room names.

**Error-state improvements**

- Unknown `:halaman` → 404; missing peserta → 404; no active tournament → 302
  `/tournament` (legacy rendered template 500s).
- Production never leaks stack traces: error pages are minimal HTML, details go
  to the server log.

**Broken legacy routes**

- `/pertandingan/rekap-medali-seni` returns **501** (legacy always 500s — the
  view never existed); an additive implementation is a documented follow-up.
- `/pertandingan/rekap-medali` keeps the legacy cross-tournament failure on the
  seeded data (`kind: error`, status-only parity) but computes correctly when the
  data is consistent.

**Fixed legacy bugs**

- `getTipeSeni` comma-operator bug (seni type detection collapsed to `ganda`);
- `isBlank('{}')` initialisation bug (seni matches with an empty blob);
- undeclared `moment` usage;
- `ReferenceError` in the tournament seed path;
- GET-side bye writes removed (read-only requests no longer mutate brackets);
- unknown match status is mapped instead of leaking;
- `bracket-info` null-dereference for classes whose categories were deleted is
  guarded.

**Seni**

- Publish now sets `status = SELESAI` (legacy left `BERJALAN`).
- Ganda disqualification reaches the payload/screens (`DIS`), which legacy
  dropped.
- `current_url` is passed to the dewan/display screens so the PDF button works
  (legacy rendered an empty `printed_url`).

**Tanding**

- Winner announcement still does **not** set `SELESAI` (legacy parity; the dewan
  screen only resolves `BERJALAN` matches).

**Importer**

- 9 documented dirty rows are dropped (report lists each reason).
- Reason/status enums are normalised while preserving the original labels
  (`alasan_kemenangan_label`).
- Ids of surviving rows are preserved verbatim; the single-active-tournament
  invariant is enforced by a partial unique index.

**Downloads**

- `Content-Disposition` is modernised to a quoted filename plus `filename*`
  (RFC 5987) — legacy's unquoted header broke on names with spaces.

**Authentication**

- There is **no authentication** (legacy parity: the `users` table is empty).
- An optional `APP_BASIC_AUTH=user:pass` gate is enforced for every request
  into `config.basicAuth`, but **no middleware enforces it in the current build**;
  deploy behind an authenticating reverse proxy until it lands (tracked in
  `docs/SECURITY.md`).

---

## 9. Further reading

| Document | Content |
|---|---|
| [`docs/REWRITE_PLAN.md`](docs/REWRITE_PLAN.md) | architecture, decisions, phases, deviations |
| [`docs/EXECUTION_LOG.md`](docs/EXECUTION_LOG.md) | phase gates and evidence |
| [`docs/audit/`](docs/audit/) | 8 subsystem audits with `path:line` references |
| [`docs/OPERATIONS.md`](docs/OPERATIONS.md) | backup/restore, import, upgrades, logs, Chromium |
| [`docs/SECURITY.md`](docs/SECURITY.md) | threat model, hardening, backlog |
| [`docs/EVOLUTION_PLAN.md`](docs/EVOLUTION_PLAN.md) | next phase: React UI, realtime v2, draw engine v2, query layer v2 |
| [`docs/REALTIME_V2.md`](docs/REALTIME_V2.md) | delivered realtime v2 protocol: `/live`, tokens, acks, timer, known limits |
| [`docs/BYE_TEMPLATES.md`](docs/BYE_TEMPLATES.md) | codified bye layouts for n=2–19, maxima, v2 rule |
| [`scripts/verify/README.md`](scripts/verify/README.md) | parity harness and fixture rules |
