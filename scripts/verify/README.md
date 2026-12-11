# DigiSilat verification harness

Parity runners for the Bun/SQLite rewrite. Every suite compares the new app to
the **committed legacy fixtures** in `legacy/fixtures/` (captured by
`legacy/harness/`), not to live legacy behaviour. The same runners can
target the legacy oracle itself, which is how the harness proves itself.

```
scripts/verify/
├── service-parity.ts     deep-equal of the 9 service fixtures through adapters/services.ts
├── socket-parity.ts      6 recorded socket.io scenarios + lost-update concurrency test
├── db-parity.ts          row counts + sampled rows + PRAGMA checks against legacy/fixtures/db/seed.json
├── adapters/services.ts  domain-function + importer-cleanup contract (documented below)
├── db-mapping.json       legacy table/column -> normalised schema mapping + expected cleanup
├── lib/                  argv, report, compare, fixture helpers
└── .artifacts/           JSON reports (gitignored)
scripts/verify.sh         runs the suites whose target is configured, prints a summary table
```

Nothing here modifies `fixtures/**`. Regenerating fixtures is the legacy
harness's job (`legacy/harness/capture.sh`).

---

## Quick start — self-test against the legacy oracle

This proves the harness + normalisation are correct. It must be 100 % green.

```bash
# 1. boot the oracle (Docker, node:14) on 127.0.0.1:13333 — a fresh throwaway DB
legacy/harness/run.sh --no-build

# 2. run the suites against it
bun scripts/verify/socket-parity.ts --base-url http://127.0.0.1:13333
bun scripts/verify/db-parity.ts     --db seed/digisilat.seed.sqlite

# 3. stop the oracle
legacy/harness/run.sh --stop
```

Measured on the committed fixtures (oracle freshly restarted):

| suite | result |
|---|---|
| `socket-parity` | **6/6 (100.00 %)** in ~0.2 s |
| `db-parity` (seed DB) | **98/98 (100.00 %)** in ~0.1 s |
| `service-parity` | **9/9 (100 %) incl. known-error probe** |

> **Socket state warning.** `kontrol-ronde` and `input-skor` mutate the DB, and
> the fixtures were captured in a fixed order: `input-skor` expects `ronde=2`
> set by the preceding `kontrol-ronde`. Run the socket suite against a **fresh**
> app/DB (oracle: restart `run.sh`; new app: `bun run db:seed`). A second run on
> the same instance will legitimately fail. `--skip-mutating` runs read-only
> scenarios only.

---

## Gate command

```bash
# new app only: service + socket + db
BASE_URL=http://127.0.0.1:3000 DB_PATH=data/digisilat.sqlite scripts/verify.sh
```

Exit codes: `0` all executed suites passed (skips allowed), `1` any failure,
`2` setup problem / nothing to run. Per-suite JSON reports and logs are written
to `scripts/verify/.artifacts/reports/`.

> The HTTP-HTML and screenshot suites were removed together with the Edge
> runtime; pages are React screens now, so their contract is covered by the
> `bun test` HTTP/route suites instead of HTML fixtures.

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

Compares the DB to `legacy/fixtures/db/seed.json` (all 18 seeded tables):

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
| `auto` (default) | strict, **except** when the DB file's sha256 equals `legacy/fixtures/db/meta.json.seed_sha256` — the legacy seed itself has 6 documented dangling FKs (hard-deleted tournament #3, audit 02 §9) and is tolerated for the self-test |
| `strict` | any `foreign_key_check` row fails |
| `warn` | violations reported but tolerated |
| `skip` | check not run |

Sampled values are normalised for ordinary schema-cleanliness differences only:
booleans → 0/1, BigInt → number, Date → Jakarta timestamp string. Numeric ids
and all other values are compared strictly. Removing a non-dropped row or
changing a value always fails (see the expected-cleanup tests above).

---

## `scripts/verify.sh`

Reads `BASE_URL`, `LEGACY_URL`, `DB_PATH` (or the flags below), runs every suite
whose target exists, prints a summary table, and exits non-zero on failure.

| flag | meaning |
|---|---|
| `--base-url <url>` | new app target (socket/service) |
| `--legacy-url <url>` | oracle target for the socket self-test |
| `--db <path>` | DB to check (default `$DB_PATH`, else `data/digisilat.sqlite` if present) |
| `--only service,socket,db` | subset |
| `--self-test` | force socket onto `LEGACY_URL`; DB defaults to the seed fixture |

Target resolution:

* `BASE_URL` → socket + service.
* `LEGACY_URL` without `BASE_URL` → oracle self-test for socket.
* `DB_PATH` (or `data/digisilat.sqlite`) → db parity.
* Missing target ⇒ `SKIP` row, not a failure. Adapter/pending-phase ⇒
  `NOT-READY` row (warning). `VERIFY_STRICT_SERVICES=1` turns that into a failure.
* Failures always count as executed: the summary never reports "no suite had a
  configured target" when suites actually ran and failed.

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
  "suite": "socket-parity",
  "target": "http://127.0.0.1:3000",
  "startedAt": "…", "durationMs": 1234,
  "summary": { "total": 6, "passed": 6, "failed": 0, "skipped": 0, "parityPercent": 100 },
  "checks": [ { "name": "tanding-get-data", "status": "pass", "detail": "payload deep-equal" } ],
  "notes": ["…"],
  "ok": true, "exitCode": 0
}
```

---

## Fixture anomalies and how they are handled

| anomaly | handling |
|---|---|
| The golden **seed DB has 6 dangling FKs** (hard-deleted tournament `#3` rows; audit 02 §9) | `db-parity --fk-policy auto` tolerates them only when the file hash equals the committed seed (`meta.seed_sha256`); any other DB is strict. Reported in the notes, never hidden. |
| Socket fixtures are **stateful** (capture order matters) | runner replays in capture order; documented fresh-state requirement; `--skip-mutating` for read-only environments. |
| Legacy `pertandingan.data_pertandingan` JSON snapshots are **stale** relative to the relation rows (e.g. embedded `kelas.nama` "A Putra" vs current "A Putra 1") | payload composers must read relations (audit 02/03); DB parity ignores the blob and service/socket parity pin the composed payload. |
| `kategori-list` is the legacy **aggregated** `typeList` shape, not a flat row list | adapter contract documents `listKategori()` accordingly. |
| `kategori-seni-list` is a **raw Lucid model dump** (`$attributes`, `$relations`, `__setters__`, …) | fixture-side `normaliseLucidDump()` hoists attributes, merges relations, drops internals; documented in `lib/compare.ts` and the service section. |
| `tanding-pertandingan-data-13` was captured **after two mutating socket events** | `service-parity` snapshots the DB privately and replays `kontrol-ronde` + the 5th `input-skor` via adapter mutation hooks (default; `--no-replay-mutations` to disable). |
| P1 importer intentionally drops 9 legacy rows and normalises `alasan_kemenangan` | `db-parity --cleanup auto` applies `LEGACY_CLEANUP`/`expectedCleanCounts()` + `db-mapping.json#expectedCleanup`, reports the deltas as `expected cleanup` skips, and still verifies the raw label column. |
| `undian` fixtures require the `is_locked` column from the last migration | the seed DB fixture is captured *after* `migration:run` (`legacy/fixtures/db/meta.json`); use `digisilat.seed.sqlite`, not the committed repo DB. |

If a fixture itself looks wrong, **report it — do not edit it**. Fixtures are
regenerated only through `legacy/harness/capture.sh` and are
byte-compared by that harness.

---

## Constraints

* Dependencies are frozen: only Bun built-ins and `socket.io-client@4.1.3`
  (devDependency) are used.
* `scripts/verify/**` and `scripts/verify.sh` are the only writable paths in
  this task; the harness never imports `src/` outside `adapters/services.ts`.
* Typecheck: `bun run typecheck` (tsconfig includes `scripts/verify/**/*.ts`).
* Runtime (app running): socket <1 s, db <0.2 s, service <1 s.
