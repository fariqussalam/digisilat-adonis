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
├── adapters/services.ts  domain-function + importer-cleanup contract (documented below)
├── adapters/routes.ts    lazy import of src/routes/manifest.ts for the --all sweep
├── db-mapping.json       legacy table/column -> normalised schema mapping + expected cleanup
├── lib/                  argv, report, compare, HTML normalisation, PNG codec, sweep planner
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

# full GET sweep, oracle vs itself (P6 acceptance mode must be 100%):
bun scripts/verify/http-parity.ts --all \
  --base-url http://127.0.0.1:13333 --legacy-url http://127.0.0.1:13333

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
| `http-parity --all` (oracle vs oracle; 44 GET checks) | **44/44 (100.00 %)**, 11 documented skips |
| `screenshots` (oracle vs oracle, all 16 HTML routes + 2 arena) | **18/18**, 0 differing pixels |
| `service-parity` | **9/9 (100 %) incl. known-error probe, 1 skip**, exit 2 NOT-READY while the P3 `getPertandinganList` composer is pending |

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

# full gate including visual comparison and the P6 full GET sweep
BASE_URL=http://127.0.0.1:3000 \
LEGACY_URL=http://127.0.0.1:13333 \
DB_PATH=data/digisilat.sqlite \
scripts/verify.sh --sweep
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
| `--routes a,b,c` | fixture slugs **or** exact paths (`index`, `/kategori`); with `--all`, manifest path filters (exact or trailing `*`) |
| `--all` | full GET sweep from `src/routes/manifest.ts`; needs `--legacy-url` |
| `--legacy-url` | oracle/reference URL for `--all` (also `LEGACY_URL`) |
| `--include-mutating` | `--all`: include GET-side-effect routes (destructive — throwaway DBs only) |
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

### `--all` — P6 full GET sweep

```bash
bun scripts/verify/http-parity.ts --all \
  --base-url http://127.0.0.1:3000 --legacy-url http://127.0.0.1:13333
```

Requests **every read-only GET route** in `src/routes/manifest.ts` (44 concrete
checks from 44 GET registrations) from both servers:

* **Parametrised routes derive every ID from the golden seed at runtime** —
  never hardcoded. `deriveSweepIds()` reads `fixtures/legacy/db/seed.json`,
  removes the rows `LEGACY_CLEANUP` documents as dropped (e.g. officials#1,
  which is a dangling tournament-3 row the importer removes), and picks the
  lowest surviving id for the active tournament. The report records the exact
  derivation, e.g.:
  ```
  sweep ids ... tournament=5 kelas=3 kategori_seni=5 pesilat=5 pesilat_seni=2
  officials=3 pertandingan=12 undian=1 nomor_gelanggang=1 nomor_pool=1
  ```
  (`nomor_pool`/`nomor_gelanggang` are the smallest positive values in the
  seed; `kategori_seni` is the lowest surviving category with a match in that
  pool.) A table with no surviving row is a setup error naming the table.
* **HTML**: byte-equal after the same CSRF masking, plus the recorded security /
  content-type header subset.
* **JSON**: parsed and deep-compared (key order irrelevant, extra keys fail).
* **Non-HTML** (DOCX exports): status + content-type only (unstable zip bytes).
* **Legacy non-200** (e.g. `/pertandingan/rekap-medali*` → 500): **status-only**
  comparison; the Adonis debug page is not a UI contract. The candidate must
  still return the same status. One documented status deviation is accepted:
  `/pertandingan/rekap-medali-seni` legacy 500 may be candidate **501**
  (REWRITE_PLAN §6.6, until the additive seni recap lands). The same exception
  exists in fixture mode for the `rekap-medali-seni` slug.
* **Accepted deviations are masked, not failed.** `/seni/pool/:pool/dewan` and
  `/seni/pool/:pool/display` compare with the hidden `printed_url` value masked
  and are reported as `accepted-deviation: seni-current-url`: legacy never
  passed `current_url` (audit 01 §14.7) so it rendered `?for_printed=1` and the
  PDF export was broken; the rewrite passes the full path+query. The report
  lists every route where a mask was applied in notes and in the check detail.
* **Excluded, reported as SKIP**: the 10 GET-side-effect routes from audit 01
  §13.5 (`generate-jadwal`, `undian/lock`, reset-*, delete-*, seed, manual-update)
  because fetching them would mutate both databases; and `/file/download`, a
  documented §6 security deviation (arbitrary file read removed). Use
  `--include-mutating` only on throwaway DBs.
* `--routes` filters the manifest by exact path or trailing `*`
  (e.g. `--routes '/tanding/*,/seni/*'`).
* Verdict: `0` parity · `1` drift · `2` manifest/network setup error.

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
bun scripts/verify/service-parity.ts [--adapter <file>] [--tournament-id 5] \
  [--db data/digisilat.sqlite] [--replay-mutations|--no-replay-mutations] [--diff] [--json]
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
| `listPertandingan()` | `pertandingan-list` | **PENDING P3** — must be the legacy-shaped `getPertandinganList` composer (raw repo `listPertandingan(filter)` rows do NOT satisfy it); until then the fixture is reported NOT-READY, exit 2 |
| `getTandingMatchData(id)` | `tanding-pertandingan-data-13` | id = pertandingan.id (13) |
| `getSeniMatchData(id)` | `seni-pertandingan-data-5` | id = pertandingan_seni.id (5) |
| `getRekapJuara(kelasId)` | `rekap-juara-kelas-3` | kelasId 3 |
| `getRekapMedali()` | `_errors.json` (optional) | known legacy error; probe only, never fails |
| `setTandingRound(matchId, ronde)` | replay hook | optional; alias `setScoringRound(id, ronde)` |
| `addTandingScore(matchId, score)` | replay hook | optional; alias `addTandingPenilaian(input)` |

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
listKategori/listKategoriSeni/listKelas/listKontingen  fn(tournamentId)     arity >= 1
getRekapJuara                                         fn(kelasId, tournamentId) arity >= 2
getRekapMedali                                        fn(tournamentId)      arity >= 1
getTandingMatchData/getSeniMatchData                  fn(id)
setTandingRound                                       fn(matchId, ronde)
addTandingScore (new-style)                           fn(matchId, {nomorJuri,sudut,nilai,ronde})
addTandingScore (repo-style, arity 1)                 fn({pertandingan_id,juri_no,sudut,ronde,nilai})
```

The repo-style replay call deliberately omits `indikator`/`nilaiString`: the
captured socket entry has neither key, and the payload composer omits NULL
columns (that is exactly how `tanding-13` matches).

Prerequisite: the app DB must be seeded first (`bun run db:seed`, or point
`DB_PATH` at a seeded file) — the app config reads the same `DB_PATH` variable.
Active tournament id defaults to `5` (seeded) — override with `--tournament-id`
or `VERIFY_ACTIVE_TOURNAMENT_ID`. Adapter return values are normalised before
comparison: `BigInt → number`, `Date → 'YYYY-MM-DD HH:mm:ss'` (Asia/Jakarta),
`undefined → null`. Comparison is strict on types and keys (extra keys in the
new payload are a failure — the legacy JSON shape is the contract).

**Missing functions are not a crash.** An entirely missing adapter prints the
contract and exits `2`. A missing `listPertandingan` composer is reported as a
single NOT-READY fixture (`not ready: adapter must export getPertandinganList()
from src/domain/jadwal-tanding.ts (P3)`) while the other fixtures still run;
the suite then exits `2` only if there are no real mismatches (a real mismatch
wins with exit `1`). `scripts/verify.sh` renders this as `NOT-READY` (warning,
not a gate failure) unless `VERIFY_STRICT_SERVICES=1`.

### State replay, private DB snapshot, Lucid fixture normalisation

* **`tanding-pertandingan-data-13` was captured after two mutating socket
  events** (`kontrol-ronde` → ronde 2, then `input-skor` → a 5th judge-1 score).
  A pristine DB cannot match it. By default the suite snapshots the app DB with
  SQLite `VACUUM INTO` into `scripts/verify/.artifacts/tmp/`, sets `DB_PATH` to
  that private copy *before* importing any `src/` module, and replays the two
  mutations through the adapter (`setTandingRound`/`setScoringRound` +
  `addTandingScore`/`addTandingPenilaian`). The real app DB is never touched;
  the snapshot is removed on exit. Replay is idempotent: it only mutates a
  pristine match (`ronde != 2`, judge-1 entries == 4).
* `--no-replay-mutations` disables the snapshot/replay (then tanding-13 only
  passes against a post-socket DB). `--db <path>` chooses the source DB.
* **Lucid dumps are normalised on the fixture side.** `kategori-seni-list` was
  captured as raw Lucid models (`$attributes`, `$originalAttributes`,
  `$relations`, `__setters__`, …). `normaliseLucidDump()` hoists `$attributes`,
  merges `$relations`, and drops every `$*`/`__setters__` key before comparing —
  that is a serialisation artefact, not the API contract. The report notes when
  this applies.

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
bun scripts/verify/db-parity.ts [--db data/digisilat.sqlite] [--cleanup auto|on|off] [options]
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

### Expected cleanup (P1 importer)

The importer intentionally cleans legacy data. `--cleanup` (default `auto`)
detects an imported DB (`legacy_ref` / `tanding_penilaian` / `__drizzle_migrations`
tables, or a sibling `migration_report.json`), loads the contract from
`src/db/import.ts` (`LEGACY_CLEANUP` / `expectedCleanCounts()` through
`adapters/services.ts`), and applies it:

| delta | treatment |
|---|---|
| 9 dropped rows (`kelas#1`, `kategori_seni#3/#16`, `kontingen#6`, `jabatan#1`, `pesilat#2/#3`, `officials#1`, `pertandingan#11`) | expected row counts are decremented and each row is reported as an `expected cleanup` **SKIP** with its documented reason |
| `kontingen#5.tournament_id` 3 → NULL | expected value neutralised before comparison |
| `pertandingan.alasan_kemenangan` `"Menang Teknk"` → `MENANG_TEKNIK` etc. | `db-mapping.json#expectedCleanup.valueMaps`; the raw legacy string is *still* verified via `alasan_kemenangan_label` |
| other documented enum/boolean normalisations | existing value normalisation + column mapping |

The real app DB currently compares **82/82 (100 %) with 11 expected skips**
(9 cleanup + 2 optional legacy-only tables). A discrepancy outside those
deltas still fails (verified by deleting a non-dropped row and by tampering
with a label). `--cleanup off` restores the raw pre-cleanup comparison;
the legacy seed self-test is 98/98 because cleanup is auto-disabled there.
If importing `src/db/import.ts` fails (mid-edit/APP_KEY), a documented fallback
snapshot in `adapters/services.ts` is used and called out in the notes.

**FK policy** (`--fk-policy`):

| value | behaviour |
|---|---|
| `auto` (default) | strict, **except** when the DB file's sha256 equals `fixtures/legacy/db/meta.json.seed_sha256` — the legacy seed itself has 6 documented dangling FKs (hard-deleted tournament #3, audit 02 §9) and is tolerated for the self-test |
| `strict` | any `foreign_key_check` row fails |
| `warn` | violations reported but tolerated |
| `skip` | check not run |

Sampled values are normalised for ordinary schema-cleanliness differences only:
booleans → 0/1, BigInt → number, Date → Jakarta timestamp string. Numeric ids
and all other values are compared strictly. Removing a non-dropped row or
changing a value always fails (see the expected-cleanup tests above).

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
| `--only http,service,socket,db,screenshots,sweep` | subset (`sweep` = http-parity `--all`) |
| `--self-test` | force http/socket to `LEGACY_URL`; DB defaults to the seed fixture |
| `--sweep` | also run the P6 full GET sweep (needs `BASE_URL` + `LEGACY_URL`) |
| `--screenshots` / `--no-screenshots` | force single-side capture / skip |

Target resolution:

* `BASE_URL` → http + socket + service (+ visual when `LEGACY_URL` also set).
* `LEGACY_URL` without `BASE_URL` → oracle self-test for http + socket.
* `DB_PATH` (or `data/digisilat.sqlite`) → db parity.
* Visual comparison needs both URLs; single-side capture only with
  `--screenshots`.
* Missing target ⇒ `SKIP` row, not a failure. Adapter/pending-phase ⇒
  `NOT-READY` row (warning). `VERIFY_STRICT_SERVICES=1` turns that into a failure.
* Failures always count as executed: the summary never reports "no suite had a
  configured target" when suites actually ran and failed (regression fixed after
  the P1 integration report).
* The sweep is opt-in (`--sweep` / `--only sweep`) so the P2–P5 gate is not
  drowned by not-yet-implemented handlers; use it as the P6 acceptance gate.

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
| `kategori-list` is the legacy **aggregated** `typeList` shape, not a flat row list | adapter contract documents `listKategori()` accordingly. |
| `kategori-seni-list` is a **raw Lucid model dump** (`$attributes`, `$relations`, `__setters__`, …) | fixture-side `normaliseLucidDump()` hoists attributes, merges relations, drops internals; documented in `lib/compare.ts` and the service section. |
| `tanding-pertandingan-data-13` was captured **after two mutating socket events** | `service-parity` snapshots the DB privately and replays `kontrol-ronde` + the 5th `input-skor` via adapter mutation hooks (default; `--no-replay-mutations` to disable). |
| `rekap-medali-seni` is a broken legacy route (missing view → 500); the plan allows a documented 501 instead of implementing it immediately | fixture mode and `--all` accept candidate 501 when legacy is 500 (REWRITE_PLAN §6.6); any other status is a failure. |
| Legacy seni `dewan`/`display` rendered `printed_url="?for_printed=1"` because `SeniController.halaman` never passed `current_url` (audit 01 §14.7); the rewrite passes the full path+query | `--all` masks that one input value on both sides and reports `accepted-deviation: seni-current-url`; it is not counted as a failure. |
| P1 importer intentionally drops 9 legacy rows and normalises `alasan_kemenangan` | `db-parity --cleanup auto` applies `LEGACY_CLEANUP`/`expectedCleanCounts()` + `db-mapping.json#expectedCleanup`, reports the deltas as `expected cleanup` skips, and still verifies the raw label column. |
| Full GET sweep cannot safely fetch the 10 GET-side-effect routes | reported as documented SKIPs; `--include-mutating` opts in on throwaway DBs only. `/file/download` is a documented §6 deviation SKIP. |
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
