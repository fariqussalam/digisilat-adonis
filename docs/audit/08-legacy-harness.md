# 08 — Legacy App Boot & Golden-Fixture Harness

Repo: `/home/agent/digisilat-adonis` (branch `rewrite`, HEAD `5ab40492d5ef7c9551fb181b688b2f6f6cd3187e`).
Scope: determine whether the legacy AdonisJS 4.1 app can be booted in this environment, set up a reproducible oracle harness, capture golden fixtures, and assess non-HTTP oracle options for the Bun + SQLite rewrite.
Rule followed: **no application source was modified.** All install/build artifacts live in `.legacy-harness/` (gitignored) or inside Docker; the repo root has no `node_modules`. The only writes are `scripts/legacy-harness/`, `fixtures/legacy/`, this file, and two `.gitignore` lines.

---

## 1. Verdict

**Feasible, and done.** The legacy app boots unmodified on **Node 14 in Docker** and renders every required page. A full oracle harness is in place and produces **60 byte-stable fixture files** (19 HTTP route records, 6 socket scenarios, 9 service-layer JSON fixtures, plus schema/seed DB dumps).

Evidence:

```text
GET /                             200   7,761 B
GET /tournament                   200  10,508 B
GET /kategori                     200  42,308 B
GET /peserta/tanding              200  14,207 B
GET /undian/tanding               200  11,071 B
GET /pertandingan/jadwal/tanding  200  25,882 B
```

- Docker (`29.10.1`) worked on the first attempt; no fallback was needed.
- `npm ci --production` succeeds in 13 s; **no `--ignore-scripts`, no dependency removal, no source patching**.
- Two consecutive `capture.sh` runs produce identical hashes for every fixture except the gitignored `.capture.json` timestamp.
- Direct service-layer calls without HTTP also work (`ignitor.fire()`), so the DB+services can be used as a second oracle (§11).

Everything needed to reproduce is in `scripts/legacy-harness/` (README included).

---

## 2. Environment probed

| Tool | Version | Notes |
|---|---|---|
| Host Node | v26.14.0 | **cannot boot the app** (§4) |
| Host npm | 11.21.3 | only used for the negative Node 26 test |
| bun | 1.4.5 | not needed; Adonis 4.1 is not Bun-compatible without a rewrite |
| docker | 29.10.1 | engine reachable, network available |
| `~/.nvm` | only v26.14.0 | nvm fallback not required |
| rsync / curl / git | present on host | required by `run.sh`/`capture.sh` |

Oracle runtime (inside image): `node v14.21.3`, `npm 6.14.18`, Debian 10 (glibc 2.28), Python 3.7.3 (used only by `seed-db.py`).

Resolved app dependency versions (also in `fixtures/legacy/meta.json`):

```text
@adonisjs/framework 5.0.13   @adonisjs/lucid 6.2.1    @adonisjs/ignitor 2.0.8
@adonisjs/session 1.0.29     @adonisjs/shield 1.0.8   sqlite3 5.0.2
socket.io 4.1.2              puppeteer 10.0.0         (harness) socket.io-client 4.1.3
```

Image: `digisilat-legacy:node14`, 1.6 GB (base `node:14-buster` is 1.35 GB).

---

## 3. Node-version constraints (task 1)

Why Node 14 is the sweet spot:

- **AdonisJS 4.1** (`@adonisjs/framework 5.0.13`, `@adonisjs/ignitor 2.0.8`) is a 2018-era stack. Its dependency tree assumes old Node/Buffer semantics; it has no engines field pinning a version.
- **`sqlite3@5.0.2`** ships **N-API (napi-v3) prebuilds**, not per-ABI V8 bindings. `node-pre-gyp` in the Node 14 image downloads `napi-v3-linux-x64/node_sqlite3.node` without compiling (the install log shows `Using request for node-pre-gyp https download` and `Success: ... is installed via remote`). N-API means the *binding* also loads on newer Node (confirmed in the Node 26 test), so sqlite3 itself is not the blocker.
- **`puppeteer@10`** downloads Chromium at install time. We set `PUPPETEER_SKIP_DOWNLOAD=1` (recognised: `INFO Skipping browser download`). This does not affect HTML rendering, only `POST /pertandingan/export-pdf`.
- **`pupeteer@0.0.1`** (the typo dependency) resolves to a real, harmless stub package; it is a no-op at boot. Removing it is unnecessary.

Node 26 negative result (host test in `/tmp/legacy-node26`, outside the repo):

```text
$ PUPPETEER_SKIP_DOWNLOAD=1 npm ci --omit=dev     # npm 11, success, 728 packages
$ APP_KEY=... node server.js
TypeError: Cannot read properties of undefined (reading 'prototype')
  at node_modules/buffer-equal-constant-time/index.js:37
  at node_modules/jwa/index.js:1
```

So the failure is in the old session/JWT-era crypto path (`buffer-equal-constant-time`/`jwa`), not sqlite3. Node 16 would likely also work (same N-API binding) but was **not** tested; Node 14 is the verified oracle. The nvm route (`nvm install 14`) is a viable fallback on a Docker-less host, but Docker is cleaner because it also pins Debian/glibc/python.

---

## 4. How the app was booted (exact commands)

### 4.1 First successful one-off boot (before the harness existed)

```bash
cd /home/agent/digisilat-adonis
docker pull node:14-buster

# stage an isolated copy so the repo is never touched
rsync -a --delete --exclude='.git' --exclude='node_modules' \
  --exclude='.legacy-harness' --exclude='.idea' ./ .legacy-harness/buildroot/

# install production deps inside the container (node_modules in the copy only)
docker run --rm -v "$PWD/.legacy-harness/buildroot":/app -w /app \
  -e PUPPETEER_SKIP_DOWNLOAD=1 -e PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=1 \
  node:14-buster npm ci --production
# -> added 728 packages in 13.61s
# -> sqlite3 ... napi-v3-linux-x64 ... installed via remote
# -> puppeteer install.js: "Skipping browser download"

# boot (APP_KEY is REQUIRED; .env has APP_KEY= empty)
docker run --rm -d --name legacy-test \
  -v "$PWD/.legacy-harness/buildroot":/app -w /app \
  -e APP_KEY=0123456789abcdef0123456789abcdef \
  -e PORT=3333 -p 13333:3333 \
  node:14-buster node server.js

curl -sS -o /tmp/root.html -w 'status=%{http_code} bytes=%{size_download}\n' \
  http://127.0.0.1:13333/
# status=200 bytes=7783
```

Every required route then returned 200 (`/tournament`, `/kategori`, `/peserta/tanding`, `/undian/tanding`, `/pertandingan/jadwal/tanding`, …).

### 4.2 Migrations on a COPY (task 2 requirement)

```bash
# inside the harness container, against the throwaway /work copy
docker exec -w /work digisilat-legacy-harness node ace migration:run
# migrate: 1624810777842_kunci_undian_schema.js
# Database migrated successfully in 96 ms
```

This revealed a real repo issue: **the committed DB has 25 of 26 migrations applied.** `1624810777842_kunci_undian_schema` adds `undian.is_locked`, which `resources/views/undian/{tanding,seni}.edge` read. The harness now always runs `migration:run` on the throwaway copy before starting the server; the seed fixture includes the column. (The rendered `/undian/*` HTML was byte-identical before/after the migration because the new column defaults to `0` and the views only test `== true`, but the schema must still match for rewrite tests.)

### 4.3 The harness commands

```bash
scripts/legacy-harness/run.sh                 # build if needed + start (port 13333)
scripts/legacy-harness/run.sh --no-build      # start prebuilt image
scripts/legacy-harness/run.sh --rebuild       # docker build --no-cache
scripts/legacy-harness/run.sh --status|--logs|--stop
scripts/legacy-harness/capture.sh             # regenerate ALL fixtures
scripts/legacy-harness/seed-db.sh             # regenerate only fixtures/legacy/db/
```

Under the hood `run.sh` stages `.legacy-harness/buildroot`, builds `scripts/legacy-harness/Dockerfile` (`node:14-buster` + `npm ci --production` + harness-only `socket.io-client` in `/opt/harness-deps`), then runs a container with `scripts/legacy-harness/` mounted at `/harness:ro` and `fixtures/legacy/` at `/out`. `entrypoint.sh` materialises `/work` from the image, runs `node ace migration:run`, and execs `node server.js`.

---

## 5. Behaviour-relevant findings from booting (task 1)

| Finding | Evidence | Consequence for rewrite |
|---|---|---|
| `APP_KEY` is empty in `.env` | `.env:7` `APP_KEY=`; `config/app.js:30` `Env.getOrFail('APP_KEY')` | App cannot boot without an env override. Harness passes a fixed 32-char **non-secret dev key**. |
| `DB_FILENAME` is dead config | `.env:5`, but `config/database.js:33` uses `Env.get('DB_DATABASE','digisilat')` → `database/<name>.sqlite` | The effective DB is always `database/digisilat.sqlite` unless `DB_DATABASE` is set. Document/remove `DB_FILENAME` in the rewrite. |
| Committed DB is one migration behind | `adonis_schema` has 25 rows; `database/migrations/` has 26 files; `migration:run` applies `kunci_undian` | Run migrations on the oracle copy; seed fixture is the migrated DB. |
| `CACHE_VIEWS=false` | `.env:4`; `config/app.js:107` | Views compile per request; HTML is deterministic anyway. |
| Shield CSRF token is the only volatile part of rendered pages | two consecutive `curl`s of `/kategori` differed only in `data-csrf` | Fixtures mask tokens; the rewrite must match markup **except** token values. |
| `HOST=0.0.0.0`, `PORT=3333` | `.env:1-2` | Container publishes 13333→3333. |
| `puppeteer` only used by PDF export | `app/Controllers/Http/TandingController.js:5,151-163` | Chromium download skipped; PDF export is out of scope for these fixtures. |
| Seed data has a cross-tournament reference | pesilat→kontingen 5 belongs to tournament 3, but `rekap-medali` builds from tournament-5 kontingen | `GET /pertandingan/rekap-medali` and `/rekap-medali-seni` 500 with `TypeError: Cannot read property 'medali' of undefined` (§10). |

---

## 6. Harness design

```text
scripts/legacy-harness/
├── Dockerfile            node:14-buster; prod deps; harness socket.io-client in /opt/harness-deps
├── run.sh                stage + build + start + health check; --rebuild/--no-build/--build-only/--stop/--logs/--status
├── stop.sh               alias for run.sh --stop
├── entrypoint.sh         /work copy + migration:run + exec node server.js
├── prepare-app.sh        materialises the throwaway /work tree (shared by entrypoint & seed-db)
├── capture.sh            one-shot regeneration of all fixtures
├── routes.txt            manifest: <slug> <path> <required|optional>
├── capture-routes.js     HTTP capture + CSRF normalisation + status-only records for 5xx
├── capture-sockets.js    6 socket.io scenarios (read + mutating, against throwaway DB)
├── capture-services.js   9 direct service-layer fixtures (ignitor.fire(), no HTTP)
├── capture-meta.js       provenance (git sha, node, dep versions, DB hashes)
├── seed-db.sh / seed-db.py  migrated seed DB + committed DB + schema.sql + seed.json + meta
└── README.md             operator documentation
```

Design guarantees:

1. **Repo untouched** — no `node_modules` in the repo; install artifacts live in the Docker image and `.legacy-harness/buildroot` (gitignored).
2. **Throwaway DB** — the app always runs on `/work/database/digisilat.sqlite`, recreated from the image per container. Socket scenarios may mutate it; the next `docker run` starts clean.
3. **Idempotent** — every capture starts a fresh container, deletes prior `http/`, `socket/`, `services/` output dirs, rewrites `db/` and `meta.json`.
4. **Deterministic** — see §7.
5. **No app-source changes** — the only injected values are environment variables (`APP_KEY`, `PORT`, `NODE_ENV`, `CACHE_VIEWS`).

---

## 7. Determinism and normalisation

Verified by capturing twice and diffing hashes of all files except `.capture.json`:

```bash
find fixtures/legacy -type f ! -name '.capture.json' | sort | xargs sha256sum > /tmp/a
scripts/legacy-harness/capture.sh --no-build
find fixtures/legacy -type f ! -name '.capture.json' | sort | xargs sha256sum > /tmp/b
diff /tmp/a /tmp/b   # empty -> 60 files identical
```

Normalisations:

| Volatile input | Treatment |
|---|---|
| CSRF token (`data-csrf="…"`, `name="_csrf" value="…"`) | replaced with `__CSRF_TOKEN__` in captured HTML |
| `adonis_schema.migration_time` written by `migration:run` (CURRENT_TIMESTAMP) | pinned to `2021-06-25 14:48:42` in the seed copy + `VACUUM`, so the seed `.sqlite` bytes are stable |
| timestamps created during socket/service capture (2025+) | masked to `__CAPTURE_TIME__`; 2021 seed timestamps preserved |
| 5xx Adonis debug pages (stack traces, absolute paths, large) | status/headers recorded, body intentionally not captured |
| DOCX/zip export bytes (embedded creation timestamps) | status/headers recorded, body intentionally not captured |
| capture wall-clock time | only in gitignored `fixtures/legacy/.capture.json` |

---

## 8. Fixture inventory

### 8.1 HTTP — `fixtures/legacy/http/<slug>/`

16 pages captured with real HTML; 1 non-HTML export and 2 known-500 routes are
recorded status/headers only.

| slug | path | status | bytes |
|---|---|---|---|
| index | `/` | 200 | 7,761 |
| tournament-index | `/tournament` | 200 | 10,508 |
| tournament-create | `/tournament/create` | 200 | 9,245 |
| kategori-index | `/kategori` | 200 | 42,308 |
| kategori-seni-create | `/kategori-seni/create` | 200 | 8,987 |
| peserta-tanding | `/peserta/tanding` | 200 | 14,207 |
| peserta-seni | `/peserta/seni` | 200 | 11,983 |
| peserta-official | `/peserta/official` | 200 | 10,762 |
| undian-tanding | `/undian/tanding` | 200 | 11,071 |
| undian-seni | `/undian/seni` | 200 | 8,789 |
| undian-bagan | `/undian/bagan` | 200 | 14,948 |
| jadwal-tanding | `/pertandingan/jadwal/tanding` | 200 | 25,882 |
| jadwal-seni | `/pertandingan/jadwal/seni` | 200 | 14,836 |
| tanding-gelanggang-1 | `/tanding/gelanggang/1` | 200 | 11,058 |
| seni-pool-1 | `/seni/pool/1` | 200 | 7,403 |
| cetak-jadwal-tanding-all | `/pertandingan/cetak-jadwal-tanding/all` | 200 | non-HTML (DOCX export, status only) |
| rekap-juara | `/pertandingan/rekap-juara` | 200 | 10,165 |
| rekap-medali | `/pertandingan/rekap-medali` | **500** | — (status only) |
| rekap-medali-seni | `/pertandingan/rekap-medali-seni` | **500** | — (status only) |

Each page directory has `body.html` + `meta.json` (status, `kind`
`html|error|non-html`, `content-type`, security headers, sha256, bytes);
`http/_index.json` is the sorted summary. `kind: non-html` is used for
`/pertandingan/cetak-jadwal-tanding/all`, which streams a DOCX built by
`easy-template-x` (zip creation timestamps make the bytes unstable, so the body
is not committed).

### 8.2 Socket — `fixtures/legacy/socket/`

Captured with `socket.io-client@4.1.3` against `socket.io@4.1.2`; the room name is `${query.type}-${query.pertandinganId}`.

| scenario | emit → receive | note |
|---|---|---|
| `tanding-get-data` | `get-data-pertandingan {pertandinganId:13}` → `data-pertandingan` | full match payload incl. `merah`/`biru`/`kelas`/`dewanJuri`/`nomor_partai` |
| `tanding-timer-command` | `timer-command {...}` → `timer-command` | server echoes the payload to the room |
| `tanding-kontrol-ronde` | `kontrol-ronde {pertandinganId:13,ronde:2}` → `kontrol-ronde` | receives scalar `2`; writes DB |
| `tanding-input-skor` | `input-skor {pertandinganId:13,nomorJuri:1,nilai:{sudut:'merah',nilai:1,ronde:1}}` → `data-pertandingan` | receives updated match; writes DB |
| `seni-get-data` | `get-data-pertandingan-seni {pertandinganId:5}` → `data-pertandingan-seni` | seed seni row has `data_pertandingan={}`, so payload is the uninitialised shape |
| `tanding-refresh-pertandingan` | client B `refresh-pertandingan 13` → client A `refresh` | no payload; requires a second client to observe |

### 8.3 Service layer — `fixtures/legacy/services/`

`tournament-list`, `kategori-list`, `kelas-list`, `kontingen-list`,
`kategori-seni-list`, `pertandingan-list`, `tanding-pertandingan-data-13`,
`seni-pertandingan-data-5`, `rekap-juara-kelas-3` (+ `_index.json`,
`_errors.json`). `rekap-medali` is recorded as a *known error* (same 500 root cause).

### 8.4 DB — `fixtures/legacy/db/`

| file | content |
|---|---|
| `digisilat.seed.sqlite` | **migrated** seed DB (committed DB + `kunci_undian`), deterministic bytes (`86c4e86b…`) |
| `digisilat.committed.sqlite` | verbatim `database/digisilat.sqlite` (`9d9ddf5d…`, 147,456 B) |
| `schema.sql` | CREATE statements, incl. `undian.is_locked` |
| `seed.json` | all 18 user tables as JSON rows |
| `meta.json` | hashes, per-table counts, 26 applied migrations, integrity check `ok` |

Table counts: `kelas=31, kontingen=41, pesilat=14, pesilat_seni=6, pertandingan=11, pertandingan_seni=3, kategori_seni=14, undian=5, peserta_undian=12, kualifikasi=6, eliminasi=4, officials=5, jabatan=5, settings=2, tournament=3, users=0, anggota_seni=0, adonis_schema=26`.

---

## 9. Regenerating fixtures / CI verification

```bash
# full regeneration (build if needed, fresh container, fresh DB)
scripts/legacy-harness/capture.sh

# verify the committed fixtures still match the legacy app
find fixtures/legacy -type f ! -name '.capture.json' | sort | xargs sha256sum > /tmp/before
scripts/legacy-harness/capture.sh --no-build
find fixtures/legacy -type f ! -name '.capture.json' | sort | xargs sha256sum > /tmp/after
diff /tmp/before /tmp/after
```

Because capture writes into the working tree, CI should either run it and
`git diff --exit-code fixtures/legacy`, or copy `fixtures/legacy` to a temp
location first. Regeneration is cheap (§10), so it can run on every relevant
change.

---

## 10. Time and resource cost

| Step | Measured |
|---|---|
| `docker pull node:14-buster` | ~1–2 min (network), one-time |
| `docker build` no cache (`capture.sh --rebuild`) | 45 s total including capture |
| cold image build + start (with BuildKit layer cache) | 15.5 s |
| warm start (image present) | ~8 s |
| `npm ci --production` inside image | 13.6 s, 728 packages |
| full capture (routes + sockets + services + seed + meta) | 5–8 s |
| image disk | 1.6 GB; repo copy 28 MB |

---

## 11. Non-HTTP oracle assessment (task 5)

**Verdict: yes, and it is the recommended primary oracle for domain logic.**

AdonisJS 4's `Ignitor` has `async fire()` which performs the full boot
(autoloading, providers, aliases, `start/*` preloads) but **does not start an
HTTP listener** (`node_modules/@adonisjs/ignitor/src/Ignitor/index.js:728-771`).
After that the global `use()` resolver is available (installed by
`@adonisjs/fold/index.js:17`, `global.use = ioc.use.bind(ioc)`), so application
services can be instantiated and called directly.

This is implemented in `capture-services.js`:

```js
process.env.DB_DATABASE = 'digisilat-services'      // private DB copy
fs.copyFileSync('/work/database/digisilat.sqlite',
                '/work/database/digisilat-services.sqlite')

const fold = require('/work/node_modules/@adonisjs/fold')
const { Ignitor } = require('/work/node_modules/@adonisjs/ignitor')
await new Ignitor(fold).appRoot('/work').fire()     // no HTTP server

const TandingService = use('App/Services/TandingService')
const data = await new TandingService().getPertandinganData(13)
```

It produced 9 JSON fixtures (tournament list, kategori/kelas/kontingen lists,
pertandingan list, tanding/seni match data, rekap juara) in ~1.6 s of boot time.
Notes/caveats:

- `fire()` also preloads `start/socket.js`, which constructs the socket.io
  server on the (non-listening) Adonis `Server` instance; this is harmless.
- Services are not read-only by nature (they use Lucid models); always point
  `DB_DATABASE` at a throwaway copy, as the script does.
- `APP_KEY` must still be set (the config is loaded during boot).
- Boot cost is ~1.6 s per process; batch many calls per process rather than one
  process per fixture.
- Service results are richer and more stable than HTML for logic parity, but
  they do **not** replace HTML fixtures for UI parity: view rendering needs the
  Edge context (`csrfToken`, `style()`, `route()`, `activeTournament`), so
  rendered-page oracles should still go through HTTP.

Recommended oracle stack for the rewrite:

1. **Seed DB fixture** (`fixtures/legacy/db/digisilat.seed.sqlite`) — copy per
   test; guarantees identical input data. Highest value, cheapest.
2. **Service fixtures** (`fixtures/legacy/services/*.json`) — assert business
   logic (lists, match payloads, rekap) directly, no HTTP.
3. **HTTP HTML fixtures** (`fixtures/legacy/http/**`) — assert server-rendered
   UI parity after normalising CSRF tokens.
4. **Socket fixtures** (`fixtures/legacy/socket/**`) — assert realtime payload
   shapes/emits for the live-scoring clients.

The DB itself can additionally be diffed directly: `seed.json`/`schema.sql` make
schema and data changes reviewable in git without opening SQLite.

---

## 12. Limitations and known failures

1. **`GET /pertandingan/rekap-medali` and `/rekap-medali-seni` return 500** with
   the committed seed data. Root cause traced: `RekapService.getRekapMedali`
   (`app/Services/RekapService.js:141-...)` builds `rekapList` only for
   kontingen of the active tournament (`tournament_id=5`), then indexes
   `rekapList[kontingen_id]`. The seeded `pertandingan` rows for tournament 5
   reference a pesilat whose `kontingen_id=5` belongs to **tournament 3**
   (`kontingen.tournament_id=3`), so the lookup is `undefined` →
   `TypeError: Cannot read property 'medali' of undefined`. This is legacy
   data/bug behaviour, not a harness problem. Recorded as status-only fixtures;
   the rewrite should decide explicitly whether to reproduce or fix it.
2. **PDF export is not exercised**: `TandingController.exportToPdf`
   (`app/Controllers/Http/TandingController.js:151-163`) launches Puppeteer;
   Chromium download is skipped in the oracle image. To capture PDFs, rebuild
   without `PUPPETEER_SKIP_DOWNLOAD` and install Chromium's shared libraries.
3. **Mutating POST/GET routes are not captured** (`tournament/save`,
   `undian/undi`, `generate-jadwal`, `export`, deletes, etc.). They need
   fixtures with controlled inputs; `capture-sockets.js` covers the live-scoring
   read/write events that matter most. Several of these are GET routes that
   mutate state (`/undian/lock`, resets, deletes) — a rewrite design smell
   documented in doc 01.
4. **`GET /pertandingan/bracket-info` and `/get-nilai`** 500 without query
   parameters and are intentionally excluded from the manifest.
5. **No auth**: `users` is empty and no route is protected (middleware groups
   commented out), so no login/session fixtures exist. `APP_KEY`-encrypted
   cookie/session behaviour is therefore only exercised at the framework level.
6. **Only Node 14 verified**; Node 16 likely works (N-API sqlite3) but untested.
   Node 18+ is untested and Node 26 is proven broken (§3).
7. **Static assets are not captured** — out of scope; the rewrite keeps
   `public/` as-is per the plan.
8. Docker image is 1.6 GB and `npm ci` needs network on first build; cache the
   image in CI to keep capture at ~8 s.
9. **File exports are not byte-stable**: `GET /pertandingan/cetak-jadwal-tanding/all`
   returns a DOCX (`application/octet-stream`) generated by `easy-template-x`;
   the zip embeds creation timestamps, so only status/headers are recorded.
   Capture and zip-normalise exports separately if byte parity is required.

---

## 13. Fallback plan (not needed here, kept for contingency)

If Docker or npm had been unavailable, the order of preference would have been:

1. **`nvm install 14` / `16` on the host** — most likely to work; `sqlite3@5.0.2`
   pulls N-API prebuilds, so no compiler is required. Then run the same
   `run.sh` flow without Docker (`npm ci --production` in a copy, `node
   server.js`). Untested here only because Docker worked.
2. **Static + DB oracle** — `fixtures/legacy/db/` already gives the committed
   data and schema; a test bench can call the legacy JS services with a minimal
   `use()` resolver shim (they are plain classes, but they depend on Lucid, so
   this degrades to option 4).
3. **Snapshot existing DB + re-render Edge templates with a minimal
   Edge-compatible renderer** — Edge 1.x syntax (`@layout`, `@section`,
   `{{ }}`, `@if`) plus globals `csrfToken`, `style()`, `script()`, `route()`,
   `url`, `activeTournament`. A one-off renderer could emit HTML without the
   Adonis runtime, but it would not be authoritative because the legacy Edge
   compiler version and helpers must be reproduced exactly. Only reasonable if
   the app cannot boot at all.
4. **Port-and-diff against static references** — treat the legacy repo and the
   committed HTML/screens as the spec, port to Bun + SQLite, and diff page by
   page manually. Highest effort, lowest confidence; avoid now that a real
   oracle exists.

Since the legacy app boots and captures deterministically, options 1–4 are
contingency only.

---

## 14. Git hygiene / artifacts

- Modified: `.gitignore` (adds `.legacy-harness/`, `fixtures/legacy/.capture.json`).
- Added: `scripts/legacy-harness/**`, `fixtures/legacy/**`, `docs/audit/08-legacy-harness.md`.
- **No application source changed.** `git status` shows only those paths.
- No `node_modules` at repo root; all dependency installs are inside the Docker
  image and `.legacy-harness/buildroot` (gitignored).
- `fixtures/legacy/db/*.sqlite` are binary but small (147 KB each), which is
  acceptable for a golden oracle; remove them from git and regenerate if size
  becomes an issue.

## Appendix A — raw command transcript (key steps)

```bash
docker pull node:14-buster
# Digest: sha256:a158d3b9... Status: Downloaded newer image for node:14-buster

docker run --rm node:14-buster bash -lc 'node -v; npm -v; python3 --version; make --version|head -1; g++ --version|head -1'
# v14.21.3 / 6.14.18 / Python 3.7.3 / GNU Make 4.2.1 / g++ 8.3.0

npm ci --production          # inside image
# added 728 packages in 13.61s
# [sqlite3] Success: ".../napi-v3-linux-x64/node_sqlite3.node" is installed via remote
# puppeteer install.js: **INFO** Skipping browser download

node server.js               # first boot
# info: serving app on http://0.0.0.0:3333
# curl / -> status=200 bytes=7783

node ace migration:run       # on the /work copy
# migrate: 1624810777842_kunci_undian_schema.js
# Database migrated successfully in 96 ms

scripts/legacy-harness/capture.sh --rebuild
# [capture-routes] captured 19 routes -> /out/http
# [capture-sockets] captured 6 scenarios -> /out/socket
# [capture-services] captured 9 fixtures -> /out/services
# elapsed 45 s (no-cache build + full capture)
```

## Appendix B — fixture hashes (stable snapshot)

`fixtures/legacy/meta.json` records:

```json
{
  "git": {"branch": "rewrite", "sha": "5ab40492d5ef7c9551fb181b688b2f6f6cd3187e"},
  "runtime": {"node": "v14.21.3", "platform": "linux", "arch": "x64"},
  "dependencies": {"@adonisjs/framework": "5.0.13", "sqlite3": "5.0.2", "socket.io": "4.1.2", "...": "..."},
  "database": {
    "committed_sha256": "9d9ddf5d805e20c0f101ad54c7c010707550136d3c77d19aaa35a1a224ea5bff",
    "seed_sha256": "86c4e86bcca226ffef0aef77dd8dce11012afc83397c8c881c86a8febbd55337"
  }
}
```

`fixtures/legacy/db/meta.json` additionally records `integrity_check: "ok"`,
`migrations_applied: 26`, per-table row counts, and the pinned migration
timestamps.
