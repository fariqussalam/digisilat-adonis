# Legacy DigiSilat oracle harness

Reproducible way to boot the **legacy AdonisJS 4.1 app** (branch `rewrite`) and
capture golden fixtures for the Bun + SQLite rewrite. The working tree is never
modified, dependencies are installed in a Docker image, and the app runs against
a throwaway copy of `database/digisilat.sqlite`.

**Status: WORKING.** Node 14 container, all six required routes return 200, and
the *whole* fixture set is byte-identical across runs (60 files).

```text
required routes:
  GET /                            200
  GET /tournament                  200
  GET /kategori                    200
  GET /peserta/tanding             200
  GET /undian/tanding              200
  GET /pertandingan/jadwal/tanding 200
```

## Requirements

- docker (tested 29.10.1) with network access to Docker Hub and npmjs
- `rsync`, `curl`, `bash`, `git` on the host
- ~2 GB disk for the image (`node:14-buster` + deps = 1.6 GB)

Node on the host is **irrelevant** (Node 26 will not run this app — see below).

## Commands

```bash
# build image if needed + start a fresh container (host port 13333 -> 3333)
scripts/legacy-harness/run.sh

# start without rebuilding the image
scripts/legacy-harness/run.sh --no-build

# stop / inspect
scripts/legacy-harness/stop.sh          # or: run.sh --stop
scripts/legacy-harness/run.sh --status
scripts/legacy-harness/run.sh --logs

# rebuild the image from scratch (no cache)
scripts/legacy-harness/run.sh --rebuild

# regenerate EVERY golden fixture (fresh container + fresh throwaway DB)
scripts/legacy-harness/capture.sh

# only regenerate the seed DB fixture (fixtures/legacy/db/)
scripts/legacy-harness/seed-db.sh
```

Useful overrides:

| variable | default | purpose |
|---|---|---|
| `LEGACY_PORT` | `13333` | host port published for the app |
| `LEGACY_IMAGE` | `digisilat-legacy:node14` | image tag |
| `LEGACY_CONTAINER` | `digisilat-legacy-harness` | container name |
| `LEGACY_APP_KEY` | fixed 32-char dev key | Adonis `APP_KEY` (the repo `.env` has it empty) |
| `LEGACY_WAIT` | `60` | seconds to wait for boot |

Then, e.g. `curl -sS http://127.0.0.1:13333/tournament`.

## What run.sh does

1. Stages a clean copy of the repo (no `.git`, no `node_modules`, no
   `.legacy-harness`, no `fixtures`) into `.legacy-harness/buildroot/`.
2. `docker build` using `Dockerfile`: `node:14-buster`, `npm ci --production`
   with `PUPPETEER_SKIP_DOWNLOAD=1`, plus `socket.io-client@4.1.3` in
   `/opt/harness-deps` (kept out of the app's dependency tree).
3. Starts the container with `scripts/legacy-harness/` mounted read-only at
   `/harness` and `fixtures/legacy/` mounted at `/out`.
4. Waits for `GET /` to return 200 (fails with logs on timeout).

Inside the container, `entrypoint.sh` copies the baked app to `/work`, runs
`node ace migration:run` against that copy, then `exec node server.js`.
The committed DB at `/app/database/digisilat.sqlite` is never written to.

## What capture.sh produces

All output is under `fixtures/legacy/` (committed to git):

```text
fixtures/legacy/
├── meta.json                    provenance: git sha, node, dependency versions, DB hashes
├── .capture.json                capture timestamp (gitignored; the only volatile file)
├── http/<slug>/
│   ├── body.html                normalised HTML (CSRF tokens replaced with __CSRF_TOKEN__)
│   └── meta.json                status, kind (html/error/non-html), headers, sha256, bytes
│   └── _index.json              route summary
├── socket/<scenario>.json       query + emitted event/payload + received event/payload
├── services/<name>.json         direct legacy service return values (no HTTP)
└── db/
    ├── digisilat.seed.sqlite        migrated seed DB (use this in rewrite tests)
    ├── digisilat.committed.sqlite   verbatim repo DB (provenance)
    ├── schema.sql                   CREATE statements
    ├── seed.json                    every table as JSON rows
    └── meta.json                    hashes, row counts, migration list
```

Route list lives in `scripts/legacy-harness/routes.txt` (19 routes recorded:
16 rendered HTML pages, 1 non-HTML export recorded status-only, and 2 known-500
status records).

## Determinism

`capture.sh` starts from a pristine image and a freshly migrated DB every time,
so the fixtures are reproducible. Two consecutive captures produce identical
bytes for every file except `.capture.json` (timestamp, gitignored). Verified
with:

```bash
find fixtures/legacy -type f ! -name '.capture.json' | sort | xargs sha256sum > /tmp/a
scripts/legacy-harness/capture.sh --no-build
find fixtures/legacy -type f ! -name '.capture.json' | sort | xargs sha256sum > /tmp/b
diff /tmp/a /tmp/b        # no output
```

Normalisations that make this possible:

- **CSRF tokens** — shield emits a fresh token per request; masked in HTML.
- **Migration timestamp** — `node ace migration:run` writes `CURRENT_TIMESTAMP`
  into `adonis_schema.migration_time`; `seed-db.py` pins it to
  `2021-06-25 14:48:42` and runs `VACUUM`, so even the DB bytes are stable.
- **capture-time timestamps** — socket/service payloads mask any `2025+`
  timestamps to `__CAPTURE_TIME__` (2021 seed values are preserved).
- **5xx debug pages** — Adonis renders stack traces with absolute paths; only
  status/headers are recorded, not the body.
- **Non-HTML exports** — e.g. `/pertandingan/cetak-jadwal-tanding/all` streams a
  DOCX (zip with creation timestamps); only status/headers are recorded.

## Proof that it works without HTTP (service oracle)

`capture-services.js` boots the app with `ignitor.fire()` (no HTTP listener),
copies the DB to `/work/database/digisilat-services.sqlite`, selects it with
`DB_DATABASE`, then calls `TournamentService`, `KategoriService`,
`PertandinganService`, `TandingService`, `SeniService`, `RekapService` directly.
9 fixtures are captured this way. See `docs/audit/08-legacy-harness.md` §11.

## Known issues / gotchas

- **`APP_KEY` is empty in `.env`** and `config/app.js` calls
  `Env.getOrFail('APP_KEY')`. The harness passes a fixed 32-char non-secret dev
  key; do not reuse it outside this oracle.
- **The committed DB is one migration behind**: 26 migration files, 25 rows in
  `adonis_schema`; `1624810777842_kunci_undian_schema` (adds
  `undian.is_locked`) is missing. The harness runs `migration:run` on the
  throwaway copy, and the seed fixture includes the column.
- **`DB_FILENAME` in `.env` is dead config.** `config/database.js` reads
  `DB_DATABASE` and resolves `database/<name>.sqlite`; the default is
  `digisilat`, so the committed file is used.
- **Node 26 cannot boot this app.** On the host Node 26 install succeeds but
  boot dies in `buffer-equal-constant-time`/`jwa` with
  `TypeError: Cannot read properties of undefined (reading 'prototype')`.
  Node 14 (image) is the supported oracle runtime.
- **`pupeteer` (typo package) is harmless**; it installs a no-op stub. The real
  `puppeteer@10` install script is skipped (`PUPPETEER_SKIP_DOWNLOAD=1`), so
  `POST /pertandingan/export-pdf` (headless Chrome PDF) is **not** exercisable
  by this harness yet. Remove the skip and add Chromium deps if PDF output must
  be captured.
- **Two routes 500 on the seeded data**: `GET /pertandingan/rekap-medali` and
  `GET /pertandingan/rekap-medali-seni`. `RekapService.getRekapMedali` builds
  medals only for kontingen of the active tournament, but the seeded
  `pertandingan` for tournament 5 references a pesilat from kontingen 5
  (tournament 3) → `rekapList[kontingen_id]` is `undefined` → TypeError. It is
  recorded as a status-only fixture, not a UI contract.
- **GET routes with required query params** (`/pertandingan/bracket-info`,
  `/pertandingan/get-nilai`) 500 without arguments and are not captured.
- **File exports are not golden fixtures**: `cetak-jadwal-tanding/all` returns a
  DOCX built by `easy-template-x` with embedded timestamps. Capture it
  separately (and normalise the zip) if export bytes must be compared.
- Port 13333 in use → `docker run` fails with `port is already allocated`; set
  `LEGACY_PORT` or stop the conflicting container.

## Time cost (measured here)

| step | time |
|---|---|
| `docker pull node:14-buster` (first time) | ~1–2 min, network dependent |
| cold build + start (`docker build --no-cache`, image + npm ci 13 s) | **45 s** |
| warm start (image cached) | ~8 s |
| full capture against a running container (routes + sockets + services + seed + meta) | **5–8 s** |

## Files

```text
scripts/legacy-harness/
├── Dockerfile            node:14-buster, prod deps, socket.io-client for the harness
├── run.sh                stage + build + start + health check (--rebuild/--stop/--logs/--status/--build-only)
├── stop.sh               alias for run.sh --stop
├── entrypoint.sh         throwaway /work copy, migration:run, exec node server.js
├── prepare-app.sh        materialises /work (used by entrypoint and seed-db)
├── capture.sh            regenerate all fixtures
├── routes.txt            captured route manifest
├── capture-routes.js     HTTP golden HTML capture + CSRF normalisation
├── capture-sockets.js    socket.io event capture (6 scenarios)
├── capture-services.js   direct service-call capture (9 fixtures, no HTTP)
├── capture-meta.js       provenance metadata
├── seed-db.sh            seed DB fixture (migrated + committed copies)
├── seed-db.py            schema/rows/hash dump
└── README.md             this file
```

`fixtures/legacy/.capture.json` and `.legacy-harness/` are gitignored; the rest
of `fixtures/legacy/` is intended to be committed.
