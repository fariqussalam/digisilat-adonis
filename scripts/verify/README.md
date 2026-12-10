# DigiSilat verification harness

Parity runners for the Bun/SQLite rewrite. Every suite compares the new app to
the **committed legacy fixtures** in `fixtures/legacy/` (captured by
`scripts/legacy-harness/`), not to live legacy behaviour. The same runners can
target the legacy oracle itself, which is how the harness proves itself.

```
scripts/verify/
├── http-parity.ts        status + normalised HTML/header parity, 19 routes
├── service-parity.ts     deep-equal of the 9 service fixtures through adapters/services.ts
├── socket-parity.ts      6 recorded socket.io scenarios + lost-update concurrency test
├── db-parity.ts          row counts + sampled rows + PRAGMA checks against fixtures/legacy/db/seed.json
├── screenshots.ts        Chromium screenshots + dependency-free per-pixel diff
├── adapters/services.ts  THE ONLY import point into src/ (documented contract below)
├── db-mapping.json       legacy table/column -> normalised schema mapping
├── lib/                  argv, report, compare, HTML normalisation, PNG codec, helpers
└── .artifacts/           screenshots + JSON reports (gitignored)
scripts/verify.sh         runs the suites whose target is configured, prints a summary table
```

Nothing here modifies `fixtures/**`. Regenerating fixtures is the legacy
harness's job (`scripts/legacy-harness/capture.sh`).

---

## Quick start — self-test against the legacy oracle

This proves the harness + normalisation are correct. It must be 100 % green.

```bash
# 1. boot the oracle (Docker, node:14) on 127.0.0.1:13333 — a fresh throwaway DB
scripts/legacy-harness/run.sh --no-build

# 2. run the suites against it
bun scripts/verify/http-parity.ts   --base-url http://127.0.0.1:13333
bun scripts/verify/socket-parity.ts --base-url http://127.0.0.1:13333
bun scripts/verify/db-parity.ts     --db fixtures/legacy/db/digisilat.seed.sqlite

# …or all at once (service-parity is NOT-READY until the new domain layer lands):
scripts/verify.sh --legacy-url http://127.0.0.1:13333 --self-test --no-screenshots

# visual self-test (oracle vs itself must be pixel-identical):
bun scripts/verify/screenshots.ts \
  --base-url http://127.0.0.1:13333 --legacy-url http://127.0.0.1:13333

# 3. stop the oracle
scripts/legacy-harness/run.sh --stop
```

Measured on the committed fixtures (oracle freshly restarted):

| suite | result |
|---|---|
| `http-parity` | **19/19 (100.00 %)** in ~1.3 s |
| `socket-parity` | **6/6 (100.00 %)** in ~0.2 s |
| `db-parity` (seed DB) | **98/98 (100.00 %)** in ~0.1 s |
| `screenshots` (oracle vs oracle, all 16 HTML routes + 2 arena) | **18/18**, 0 differing pixels |
| `service-parity` | NOT-READY (exit 2) until `src/` exposes the adapter contract |

> **Socket state warning.** `kontrol-ronde` and `input-skor` mutate the DB, and
> the fixtures were captured in a fixed order: `input-skor` expects `ronde=2`
> set by the preceding `kontrol-ronde`. Run the socket suite against a **fresh**
> app/DB (oracle: restart `run.sh`; new app: `bun run db:seed`). A second run on
> the same instance will legitimately fail. `--skip-mutating` runs read-only
> scenarios only.

---

## Gate command for later phases

```bash
# new app only (fast): http + service + socket + db
BASE_URL=http://127.0.0.1:3000 DB_PATH=data/digisilat.sqlite scripts/verify.sh

# full gate including visual comparison against the oracle
BASE_URL=http://127.0.0.1:3000 \
LEGACY_URL=http://127.0.0.1:13333 \
DB_PATH=data/digisilat.sqlite \
scripts/verify.sh
```

Exit codes: `0` all executed suites passed (skips allowed), `1` any failure,
`2` setup problem / nothing to run. Per-suite JSON reports and logs are written
to `scripts/verify/.artifacts/reports/`.

---

## HTTP parity

```bash
bun scripts/verify/http-parity.ts --base-url <url> [options]
```

| option | meaning |
|---|---|
| `--base-url` | target (env `BASE_URL`) |
| `--fixtures-dir` | default `fixtures/legacy/http` |
| `--routes a,b,c` | fixture slugs **or** exact paths (`index`, `/kategori`) |
| `--normalisations <file>` | extra mask rules (see below) |
| `--timeout <ms>` | per request, default 15000 |
| `--concurrency <n>` | default 4 |
| `--diff` | show first body diff with context |
| `--json` | machine-readable report on stdout |

Comparison rules:

* **HTML fixtures** (`kind: html`): response status must equal the fixture, the
  body must be **byte-identical after CSRF masking**, and every header recorded
  in the fixture's `meta.json` must match (`content-type`, `cache-control`,
  `x-frame-options`, `x-xss-protection`, `x-content-type-options`,
  `referrer-policy`, `vary`). There is deliberately **no whitespace
  normalisation** — same Edge engine means byte equality is achievable and a
  whitespace diff is a real bug.
* **Non-HTML fixtures** (`kind: non-html`, e.g. the DOCX export): status +
  `content-type` only. Zip creation timestamps make DOCX bytes unstable, so the
  capture harness never committed them (audit 08 §12.9).
* **Known 500s** (`kind: error`, `/pertandingan/rekap-medali*`): status only.
  Adonis debug pages (stack traces, absolute paths) are not a UI contract and
  were never captured (audit 08 §7). The new app must still return 500.
* Exit `2` if the fixtures cannot be loaded, a `--routes` slug is unknown, or
  **every** request fails at the network level (unreachable target).

### Normalisation rules (HTTP)

The only built-in masks are the four Shield CSRF markup forms, applied exactly
like `scripts/legacy-harness/capture-routes.js`:

```
data-csrf="…"                  -> data-csrf="__CSRF_TOKEN__"
name="_csrf" value="…"         -> value="__CSRF_TOKEN__"
name="csrf" value="…"          -> value="__CSRF_TOKEN__"
name="csrf-token" content="…"  -> content="__CSRF_TOKEN__"
```

Anything else that is genuinely request-scoped must be declared explicitly via
`--normalisations <file>`; keep the rule as narrow as possible and per-slug:

```json
{
  "global": [
    { "pattern": "≈[0-9]+ ms", "replacement": "≈__MS__", "flags": "g" }
  ],
  "slugs": {
    "jadwal-tanding": [
      { "pattern": "\"tanggal_pertandingan\":\"[^\"]*\"", "replacement": "\"tanggal_pertandingan\":\"__TANGGAL__\"" }
    ]
  }
}
```

`__CAPTURE_TIME__` / `__CSRF_TOKEN__` sentinels already present in fixtures are
handled by the JSON comparators (`lib/compare.ts`), not by HTML masking.

---

## Service parity and the adapter contract

```bash
bun scripts/verify/service-parity.ts [--adapter <file>] [--tournament-id 5] [--diff] [--json]
```

`adapters/services.ts` is the only place the harness touches application code.
The new app must provide these functions, returning legacy-shaped JSON
(snake_case, `"1".."5"` dewanJuri maps, `-` pemenang, null timestamps, …):

| function | fixture | notes |
|---|---|---|
| `listTournaments()` | `tournament-list` | all tournament rows |
| `listKategori()` | `kategori-list` | legacy aggregated `[{type,name,list}]` shape (not raw rows) |
| `listKategoriSeni()` | `kategori-seni-list` | active tournament rows |
| `listKelas()` | `kelas-list` | active tournament rows |
| `listKontingen()` | `kontingen-list` | active tournament rows |
| `listPertandingan()` | `pertandingan-list` | legacy list shape with relations/status objects |
| `getTandingMatchData(id)` | `tanding-pertandingan-data-13` | id = pertandingan.id (13) |
| `getSeniMatchData(id)` | `seni-pertandingan-data-5` | id = pertandingan_seni.id (5) |
| `getRekapJuara(kelasId)` | `rekap-juara-kelas-3` | kelasId 3 |
| `getRekapMedali()` | `_errors.json` (optional) | known legacy error; probe only, never fails |

Lookup order (first match wins per function):

1. `--adapter <file>` / `VERIFY_SERVICES_ADAPTER`
2. `src/domain/repos.ts`, `src/domain/repos/index.ts`, `src/db/repos.ts`
3. `src/domain/services.ts`, `src/domain/services/index.ts`
4. `src/domain/payloads/index.ts`, `src/domain/payloads/tanding.ts`, `src/domain/payloads/seni.ts`
5. `src/domain/kategori.ts`, `src/domain/pertandingan.ts`, `src/domain/rekap.ts`, `src/domain/tournament.ts`

All existing modules are loaded and merged, so repos and payload composers can
satisfy different slots. A module may export the functions directly, via
`default`, via `servicesAdapter`, or from an async `createServicesAdapter()`.

**Argument adaptation** (documented in the adapter): preferred contract is
zero-argument list functions and id-taking payload getters. Because Phase 1
repos take explicit ids/filters, arity is inspected:

```
listKategori/listKategoriSeni/listKelas/listKontingen  fn(tournamentId)                 arity >= 1
listPertandingan                                      fn({kelas,nomor_gelanggang}, tid) arity >= 2
                                                      fn({ tournamentId })              arity == 1
getRekapJuara                                         fn(kelasId, tournamentId)         arity >= 2
getRekapMedali                                        fn(tournamentId)                  arity >= 1
```

Prerequisite: the app DB must be seeded first (`bun run db:seed`, or point
`DB_PATH` at a seeded file) — the app config reads the same `DB_PATH` variable.
Active tournament id defaults to `5` (seeded) — override with `--tournament-id`
or `VERIFY_ACTIVE_TOURNAMENT_ID`. Adapter return values are normalised before
comparison: `BigInt → number`, `Date → 'YYYY-MM-DD HH:mm:ss'` (Asia/Jakarta),
`undefined → null`. Comparison is strict on types and keys (extra keys in the
new payload are a failure — the legacy JSON shape is the contract).

**Missing functions are not a crash.** The suite prints the contract, the
searched modules, and exits `2`. `scripts/verify.sh` reports that as
`NOT-READY` (warning, not a gate failure) unless `VERIFY_STRICT_SERVICES=1`.

---

## Socket parity

```bash
bun scripts/verify/socket-parity.ts --base-url <url> [--concurrency N] [options]
```

* Replays the 6 fixtures in the **capture order** stored in the runner
  (`tanding-get-data → timer-command → kontrol-ronde → input-skor → seni-get-data
  → refresh-pertandingan`). Alphabetical order cannot work: `input-skor`'s
  expected payload depends on `kontrol-ronde` having set `ronde=2`.
* `refresh-pertandingan` is replayed with two clients: a listener in room
  `tanding-13` and a trigger in room `tanding-9999`, exactly like the capture.
* Uses `socket.io-client@4.1.3` (devDependency; same client version as capture)
  with `transports: ['websocket']`, `reconnection: false`, `forceNew: true`.
* Payload comparison uses the same strict comparator + `__CAPTURE_TIME__`
  wildcard as service parity.
* `--concurrency N` adds the lost-update test: N parallel `input-skor` emits
  from one socket, wait for N broadcasts, then read the match back and require
  every unique `nilaiString` marker to survive (no lost/duplicated entries).
  **Legacy fails this by design** (JSON read-modify-write race); the rewrite's
  transactional scoring must pass. Off by default so the oracle self-test stays
  green. `--concurrency-only` skips the recorded scenarios.
* `--skip-mutating` excludes `kontrol-ronde` / `input-skor`.

---

## DB parity

```bash
bun scripts/verify/db-parity.ts [--db data/digisilat.sqlite] [options]
```

Compares the DB to `fixtures/legacy/db/seed.json` (all 18 seeded tables):

* table presence (failure unless the mapping says optional),
* mapped column presence (`PRAGMA table_info`),
* total row count,
* sampled rows: lowest ids per table + `sampleIds`, column by column,
* `PRAGMA integrity_check`,
* `PRAGMA foreign_key_check`.

The new schema is normalised, so table/column mapping is configurable in
`db-mapping.json` (shipped defaults documented in the file):

```jsonc
{
  "defaults": { "required": true, "sampleRows": 3 },
  "tables": {
    "kualifikasi": {                        // legacy-only pairing table
      "required": false,
      "note": "replaced by bracket columns on pertandingan"
    },
    "pertandingan": {
      "target": "pertandingan",             // same name; can point at a view
      "columns": { "legacy_col": "new_col" },// null value = ignore column
      "ignoreColumns": ["data_pertandingan"],
      "sampleIds": [11, 13, 14, 21]
    }
  }
}
```

Shipped defaults only relax what is intentionally normalised:
`data_pertandingan` blobs (covered by service/socket parity instead) and four
legacy-only tables (`adonis_schema`, `users`, `kualifikasi`, `eliminasi`).
Row counts and sampled columns are never relaxed for `required` tables.

**FK policy** (`--fk-policy`):

| value | behaviour |
|---|---|
| `auto` (default) | strict, **except** when the DB file's sha256 equals `fixtures/legacy/db/meta.json.seed_sha256` — the legacy seed itself has 6 documented dangling FKs (hard-deleted tournament #3, audit 02 §9) and is tolerated for the self-test |
| `strict` | any `foreign_key_check` row fails |
| `warn` | violations reported but tolerated |
| `skip` | check not run |

Sampled values are normalised for ordinary schema-cleanliness differences only:
booleans → 0/1, BigInt → number, Date → Jakarta timestamp string. Numeric ids
and all other values are compared strictly.

---

## Visual regression

```bash
bun scripts/verify/screenshots.ts \
  --base-url http://127.0.0.1:3000 --legacy-url http://127.0.0.1:13333 [options]
```

* Screenshots all 16 HTML fixture routes at **1366×768**, plus **1920×1080**
  "arena" shots for `tanding-gelanggang-1` and `seni-pool-1` (`--arena`,
  `--arena-viewport`). Error/non-HTML fixtures are skipped and noted.
* Uses `puppeteer-core` (dependency) with the cached Playwright Chromium.
  Resolution order: `--chromium` / `CHROMIUM_PATH` / known Playwright cache
  paths / system Chrome.
* Artefacts: `scripts/verify/.artifacts/screenshots/<base|legacy>/…png`,
  diff heatmaps under `…/diff/` when over threshold.
* Pixel diff is implemented in `lib/png.ts` (PNG decode + per-pixel compare,
  no new dependencies). Failure threshold defaults to **0.5 %** differing pixels
  per image (`--threshold`); reported stats include diff %, max/mean channel
  delta, bounding box and the first differing pixel.
* One URL only → capture-only mode (`PASS` with the artefact path, useful for
  manual review). Both URLs → compare and fail above threshold.

### Chromium shared libraries on this workstation

The cached Playwright Chromium here needs libraries that are not installed
system-wide (`libatk-1.0.so.0`, …). The runner accepts an extracted libs tree:

```bash
CHROMIUM_LIBS=/path/to/extracted/usr/lib/x86_64-linux-gnu \
  bun scripts/verify/screenshots.ts --base-url … --legacy-url …
```

On this host such a tree already exists under
`/tmp/visfes-browser-libs*/runtime/usr/lib/x86_64-linux-gnu` and is
auto-detected. Alternatives: install the Chromium deps, or run the script inside
`mcr.microsoft.com/playwright:v1.61.1-noble` with this repo mounted and Bun
mounted into the image. If Chromium cannot launch, the suite exits `2` with
these options spelled out.

---

## `scripts/verify.sh`

Reads `BASE_URL`, `LEGACY_URL`, `DB_PATH` (or the flags below), runs every suite
whose target exists, prints a summary table, and exits non-zero on failure.

| flag | meaning |
|---|---|
| `--base-url <url>` | new app target |
| `--legacy-url <url>` | oracle target/reference |
| `--db <path>` | DB to check (default `$DB_PATH`, else `data/digisilat.sqlite` if present) |
| `--only http,service,socket,db,screenshots` | subset |
| `--self-test` | force http/socket to `LEGACY_URL`; DB defaults to the seed fixture |
| `--screenshots` / `--no-screenshots` | force single-side capture / skip |

Target resolution:

* `BASE_URL` → http + socket + service (+ visual when `LEGACY_URL` also set).
* `LEGACY_URL` without `BASE_URL` → oracle self-test for http + socket.
* `DB_PATH` (or `data/digisilat.sqlite`) → db parity.
* Visual comparison needs both URLs; single-side capture only with
  `--screenshots`.
* Missing target ⇒ `SKIP` row, not a failure. Adapter-not-ready ⇒ `NOT-READY`
  row (warning). `VERIFY_STRICT_SERVICES=1` turns that into a failure.

Reports: `scripts/verify/.artifacts/reports/<suite>.json` + `<suite>.log`.

---

## Exit codes & JSON reports

| code | meaning |
|---|---|
| `0` | all compared checks match (skips allowed) |
| `1` | at least one mismatch/diff |
| `2` | setup error: bad fixtures/flags, unreachable target, missing DB/Chromium, adapter not ready |

Every runner supports `--json`, whose schema is:

```jsonc
{
  "suite": "http-parity",
  "target": "http://127.0.0.1:3000",
  "startedAt": "…", "durationMs": 1234,
  "summary": { "total": 19, "passed": 19, "failed": 0, "skipped": 0, "parityPercent": 100 },
  "checks": [ { "name": "index", "path": "/", "status": "pass", "detail": "html, 200, 7761B" } ],
  "notes": ["…"],
  "ok": true, "exitCode": 0
}
```

---

## Fixture anomalies and how they are handled

| anomaly | handling |
|---|---|
| `GET /pertandingan/rekap-medali` and `/rekap-medali-seni` return **500** on the seeded data (cross-tournament kontingen reference) | HTTP fixtures are `kind: error`, body never captured → **status-only** comparison. `services/_errors.json` records the service-level error; service parity probes it informationally (never fails). |
| `/pertandingan/cetak-jadwal-tanding/all` streams a DOCX; zip timestamps make bytes unstable | fixture is `kind: non-html` → status + `content-type` only. Byte/structural DOCX parity belongs to the export smoke suite, not here. |
| The golden **seed DB has 6 dangling FKs** (hard-deleted tournament `#3` rows; audit 02 §9) | `db-parity --fk-policy auto` tolerates them only when the file hash equals the committed seed (`meta.seed_sha256`); any other DB is strict. Reported in the notes, never hidden. |
| Socket fixtures are **stateful** (capture order matters) | runner replays in capture order; documented fresh-state requirement; `--skip-mutating` for read-only environments. |
| Legacy `pertandingan.data_pertandingan` JSON snapshots are **stale** relative to the relation rows (e.g. embedded `kelas.nama` "A Putra" vs current "A Putra 1") | payload composers must read relations (audit 02/03); DB parity ignores the blob and service/socket parity pin the composed payload. |
| `kategori-list` fixture is the legacy **aggregated** `typeList` shape, not a flat row list | adapter contract documents `listKategori()` accordingly. |
| `undian` fixtures require the `is_locked` column from the last migration | the seed DB fixture is captured *after* `migration:run` (`fixtures/legacy/db/meta.json`); use `digisilat.seed.sqlite`, not the committed repo DB. |

If a fixture itself looks wrong, **report it — do not edit it**. Fixtures are
regenerated only through `scripts/legacy-harness/capture.sh` and are
byte-compared by that harness.

---

## Constraints

* Dependencies are frozen: only Bun built-ins, `socket.io-client@4.1.3`
  (devDependency) and `puppeteer-core` (dependency) are used. PNG handling uses
  `node:zlib`.
* `scripts/verify/**` and `scripts/verify.sh` are the only writable paths in
  this task; the harness never imports `src/` outside `adapters/services.ts`.
* Typecheck: `bun run typecheck` (tsconfig includes `scripts/verify/**/*.ts`).
* Runtime (app running): http ≈1–2 s, socket <1 s, db <0.2 s, service <1 s,
  full visual pass ≈60–90 s.
