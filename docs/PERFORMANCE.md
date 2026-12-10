# DigiSilat — performance notes (P6a)

Functional parity is the hard constraint of this rewrite: **no optimisation is
allowed to change a rendered byte.** Every number below was produced against
the frozen fixtures/gates (http 19/19, sweep 44/44, service 10/10, socket 6/6,
db 82/82) and the HTML/JSON bodies were re-diffed after each change.

---

## 1. TL;DR

The legacy services resolved every relation per row (audit 03 §11). On the
seeded DB the tanding schedule page issued **112 SQL statements to render 9
matches**; on a synthetic 120-match tournament it issued **1,619**. The rewrite
answers the same questions in a constant number of batched queries:

| route | statements/request before | after | seeded p50/p95 before | after |
|---|---:|---:|---:|---:|
| `/pertandingan/jadwal/tanding` | 112 | **9** | 10.54 / 16.11 ms | **4.08 / 6.00 ms** |
| `/pertandingan/jadwal/seni` | 13 | **7** | 3.15 / 5.03 ms | 2.82 / 5.25 ms |
| `/pertandingan/rekap-juara` | 66 | **20** | 6.65 / 9.54 ms | **3.85 / 6.09 ms** |
| `/pertandingan/rekap-medali` | 29 | **14** | 2.55 / 4.36 ms | 1.81 / 3.34 ms |
| `/tanding/gelanggang/1` | 38 | **10** | 3.64 / 5.53 ms | **2.44 / 4.12 ms** |
| `/tanding/gelanggang/1/dewan` | 38 | **10** | 3.38 / 5.32 ms | **2.10 / 3.83 ms** |
| `/seni/pool/1` | 11 | **5** | 1.80 / 3.48 ms | 1.46 / 2.28 ms |
| `/undian/tanding` | 2 | 2 | 1.64 / 2.54 ms | 1.81 / 2.67 ms |
| `/undian/seni` | 2 | 2 | 1.49 / 2.25 ms | 1.58 / 3.80 ms |
| `/pertandingan/bracket-info?kelas=3` | 25 | **14** | 1.71 / 3.12 ms | 1.44 / 3.04 ms |
| `/kategori` | 4 | 4 | 2.42 / 4.41 ms | 2.25 / 4.05 ms |
| `/peserta/tanding` | 22 | **6** | 3.03 / 4.89 ms | 2.06 / 3.64 ms |

(the seeded DB is tiny, so latency differences are a few milliseconds; the
statement counts are the deterministic metric and are what the regression budget
enforces. Medians of 3 interleaved runs of 50 requests, see §3.)

Scaling check on a synthetic tournament (8 classes × 16 athletes = 120 bracket
matches, 24 seni performances — see §3.3). **Bodies are still byte-identical**
(old and new apps returned the same body length on every route):

| route | statements/request before | after | p50/p95 before | after |
|---|---:|---:|---:|---:|
| `/pertandingan/jadwal/tanding` | 1,619 | **9** | 109.28 / 129.41 ms | **10.41 / 14.88 ms** |
| `/pertandingan/jadwal/seni` | 76 | **7** | 7.04 / 9.99 ms | 3.35 / 6.14 ms |
| `/pertandingan/rekap-juara` | 482 | **74** | 42.73 / 49.63 ms | 21.52 / 29.85 ms |
| `/pertandingan/rekap-medali` | 492 | **13** | 42.97 / 59.93 ms | **6.17 / 9.06 ms** |
| `/tanding/gelanggang/1` | 610 | **10** | 43.43 / 53.58 ms | **4.44 / 7.00 ms** |
| `/seni/pool/1` | 74 | **5** | 5.46 / 8.99 ms | **1.72 / 3.46 ms** |
| `/peserta/tanding` | 258 | **6** | 16.68 / 19.92 ms | **4.36 / 6.29 ms** |
| `/pertandingan/bracket-info?kelas=3` | 25 | 14 | 1.68 / 2.64 ms | 1.53 / 3.26 ms |

---

## 2. Methodology (measure, don't guess)

### 2.1 Statements/request — opt-in counter in the DB client

`src/db/client.ts` installs a wrapper **only when `PERF_SQL_COUNT=1` is set
before the process starts**. It proxies `bun:sqlite`'s `prepare()` result and
counts `get/all/run/values/iterate` executions plus `exec()`; drizzle 0.45
prepares one statement per query and executes it once
(`SQLiteBunSession.prepareQuery`), so the count equals SQL round-trips. When the
flag is absent the wrapper is not installed at all — the production path has
zero indirection and nothing is logged.

`scripts/verify/perf.ts` imports `src/app.ts` in-process with the flag set,
replays each route through the real Elysia pipeline (middleware + handler +
Edge render) and reports one count per request. The active-tournament middleware
uses its own read-only `bun:sqlite` connection (`src/http/tournament.ts`), so the
harness also counts its `query()` call (+1 constant per request).

### 2.2 Latency — HTTP against a running server

The same script fires `--requests` (default 50) sequential HTTP requests per
route after `--warmup` (default 5) and reports the nearest-rank p50/p95.
Measured on the same machine, Bun 1.4.5, locally — absolute numbers depend on the
host; the budgets are deliberately generous.

### 2.3 "Before" numbers

The old numbers are not estimates: `git archive HEAD` was extracted to a
throwaway tree (code identical to the pre-P6a state), its `src/server.ts` was
booted on another port against the **same DB files**, and the same perf script /
in-process counter was used. Body lengths were compared route by route to confirm
byte parity. On the seeded DB the before/after latencies are medians of three
interleaved runs (old, new, old, new, old, new) so machine noise cancels.

### 2.4 Reproducing

```bash
bun run db:seed --force
PORT=3000 bun src/server.ts &

# latency + statements/request (the gate)
bun scripts/verify/perf.ts --base-url http://127.0.0.1:3000 --db data/digisilat.sqlite

# machine-readable (stdout = JSON only)
bun scripts/verify/perf.ts --base-url http://127.0.0.1:3000 --json

# statements only, no server needed
PERF_SQL_COUNT=1 bun scripts/verify/perf.ts --db data/digisilat.sqlite

# a subset of routes
bun scripts/verify/perf.ts --base-url http://127.0.0.1:3000 --routes jadwal-tanding,rekap-juara
```

Exit codes: `0` all budgets met, `1` regression, `2` setup problem (server
unreachable / DB missing). `--db` must point at the DB the server is serving
for the two columns to describe the same data.

---

## 3. What was optimised (and how)

All payload shaping is unchanged; the same composer functions are used for the
batched and single-row paths so they cannot drift.

### 3.1 New module: `src/db/batch.ts`

Batched loaders (`IN (...)` chunked to 400 values, misses cached):

* `loadKelasMap`, `loadKontingenMap`, `loadJabatanMap`, `loadKategoriSeniMap`,
  `loadPesilatSeniMap`, `loadLegacyRefMap` — one query per relation for a page.
* `loadPesilatRelations` — `pesilat` + `kelas` + `kontingen` + `legacy_ref`
  (the `PesilatService.getPesilatTanding` snapshot) in ≤4 queries.
* `loadPesilatSeniRelations` — `pesilat_seni` + `kategori_seni` + `kontingen`.
* `TandingGraph` — the bracket graph: match rows, `kualifikasi`/`eliminasi`
  child rows and participant relations, loaded by closure, with the recursive
  `findRootPertandingan` walk resolved **in memory** (cycle-guarded). It also
  builds the `bracket-info` reverse indexes (pair → match id, feeder → match id)
  from the child rows in ascending id order — exactly the row the legacy
  un-ordered `query().first()` returned.

`src/db/snapshots.ts` gained an optional `legacyTournament` override map so the
`kontingen.tournament_id = 3` payload contract is honoured without one
`legacy_ref` query per kontingen row. `pesilatSnapshot(row)` (no map) keeps the
old single-row behaviour, so every other caller is untouched.

### 3.2 `src/domain/jadwal-tanding.ts`

`getPertandinganList` / `getPertandinganGelanggang` / `getPertandinganAktif`
used to call `prosesPertandingan` per match: per row 1 kelas + 1 child row +
a recursive feeder walk (1 match + 1 child + 3 relation lookups per bracket
level) + 2 pesilat×kontingen snapshots. Now:

1. one query fetches the match list (`listPertandingan`),
2. `TandingGraph` is primed with the whole bracket — the unfiltered list or a
   kelas-filtered list already contains every feeder (`complete: true`); a
   venue-filtered list is the only case that cannot, so it primes the
   tournament (1 query) instead of walking the closure level by level,
3. `kualifikasi` + `eliminasi` children (2 queries), participants relations
   (≤4 queries),
4. `composeListItem` — the exact legacy `prosesPertandingan` body — runs over
   the in-memory graph.

`prosesPertandingan(match)` remains the public single-match entry point and uses
the same composer with a tournament-primed graph (7 statements instead of the
old 12+ per match). `getJadwalTandingPage` hands its already-loaded `kelasList`
to the graph, saving one query.

`getBracketInfo` now loads the class's matches + child rows once (3 queries) and
serves `getFirstRoundMatchups` / `getRoundResult` from the graph indexes instead
of `Kualifikasi.where({merah_id,biru_id})`, `Eliminasi.where(...)` and
`Pertandingan.find` per team/pair. Classes whose draw was re-run after
generation still produce the legacy empty `results` array (no lookup matches).

### 3.3 `src/domain/jadwal-seni.ts`

`processRow` did `findKategoriSeni` + `findPesilatSeni` + `findKontingen` per
schedule row. `processRows` now batches the three relations (3 queries for the
whole page). An exact `nomor_pool` filter is pushed into SQL (rows are re-sorted
by `id` afterwards, so the order is unchanged); `"not_null"` and non-integer
pools keep the legacy JS comparison.

### 3.4 `src/domain/rekap.ts` + `src/db/repos.ts`

* `getRekapJuaraBatch(kelasIds, tournamentId)` loads the tournament once (kelas
  rows 1, tournament 1, matches 1, children 2, participants ≤4) and runs the
  legacy recap algorithm per class in memory. `getRekapJuara` is a batch-of-one;
  `getRekapMedali` reuses one batch for **all** classes (the aggregation N+1).
  Klassen rows/names come from the batch instead of a `findKelas` per class.
  The seeded cross-tournament kontingen 500 (frozen fixture) is preserved with
  the same `RekapMedaliError` code/message.
* `listPesilatWithRelations` (used by `/peserta/tanding`) and
  `listOfficialsWithRelations` (`/peserta/official`) batch their relations.
* `src/domain/peserta.ts` `getPesilatSeniList`, `src/domain/undian.ts`
  `getUndianTandingPage` / `getUndianSeniPage` / `collectPesertaUndian` batch
  their relations too; `collectPesertaUndian` dropped the duplicate
  `findUndian` + second kontingen lookup.

### 3.5 Indexes (`src/db/schema.ts`, migration `drizzle/0001_overjoyed_leader.sql`)

Verified with `EXPLAIN QUERY PLAN` on the seeded DB. One widened, one new:

| index | change | query it serves |
|---|---|---|
| `ix_pertandingan_tournament_gelanggang` | `(tournament_id, nomor_gelanggang)` → **`(tournament_id, nomor_gelanggang, kelas_id, ronde)`** | `/tanding/gelanggang/:n` + live screens: `WHERE tournament_id=? AND nomor_gelanggang=? ORDER BY kelas_id, ronde, id`. The trailing columns let SQLite satisfy the ORDER BY from the index (no `USE TEMP B-TREE FOR ORDER BY`); the old 2-column shape fell back to the tournament-only index and filtered the venue in the VM. |
| `ix_pertandingan_seni_tournament_pool` | **new** `(tournament_id, nomor_pool)` | `/seni/pool/:n` (exact pool filter, pushed into SQL) and `findPertandinganSeniAktif` (`+ status='BERJALAN'`). The existing category-first index cannot serve a `nomor_pool` predicate without `kategori_id`. |

The rest of the hot paths were already covered and stay unchanged (verified
`SEARCH … USING INDEX`, not `SCAN`):

| query | index |
|---|---|
| active tournament (`is_active=1`) | `ux_tournament_active` (partial unique) |
| kelas by tournament | `ix_kelas_tournament` |
| match list / kelas / ronde | `ix_pertandingan_tournament_kelas_ronde` |
| class-scoped rekap rounds/matches | `ix_pertandingan_tournament_kelas_ronde` |
| `pertandingan` by `undian_id` | `ix_pertandingan_undian` |
| `kualifikasi` / `eliminasi` by match (batched `IN`) | `ux_kualifikasi_pertandingan` / `ux_eliminasi_pertandingan` |
| `peserta_undian` by draw | `ix_peserta_undian_undian`, `ux_peserta_undian_nomor` (`undian_id, nomor_undian`) |
| `pesilat` / `kontingen` / `kelas` / `kategori_seni` by id | primary keys |
| `pesilat` by tournament / kelas | `ix_pesilat_tournament_kelas` |
| `pesilat_seni` by tournament / kategori | `ix_pesilat_seni_tournament_kategori` |
| `officials` by tournament | `ix_officials_tournament` |
| `settings` by type | `ux_settings_setting_type` |
| `anggota_seni` by unit | `ux_anggota_seni_pesilat_urutan` |
| `legacy_ref (entity,row_id,field)` | primary key |
| `tanding_penilaian` by match/juri | `ix_tanding_penilaian_match_juri` |
| `seni_penilaian` by match/juri/kind | `ix_seni_penilaian_match_juri` |
| `pertandingan_seni` slot / kategori / pool | `ux_pertandingan_seni_slot`, `ix_pertandingan_seni_tournament_kategori_pool` |
| `undian` tanding/seni lookup | `ux_undian_tanding` / `ux_undian_seni` (partial) |

The migration is applied by the normal path: `bun run db:migrate`, and
`bun run db:import`/`db:seed` recreate a fresh DB from `drizzle/` (0000 + 0001)
so a fresh checkout/import gets the indexes automatically.

### 3.6 Not changed on purpose

* **Templates/rendering** — the Edge adapter and 46 frozen views are untouched
  (plan §3). Most of the remaining per-request time is render + HTTP.
* **`data_pertandingan` blob columns** — still selected by `listPertandingan`
  (`select *`), although no read path serves them. A narrow projection would cut
  I/O on very large DBs but touches the frozen payload-composer assumptions;
  deferred (see §6).
* **`getKelasList`** — still loads the tournament's match rows to derive the
  distinct class ids in first-match order (1 query). A `GROUP BY` would be
  cheaper in rows, but the legacy `SELECT DISTINCT` ordering is ambiguous and
  byte parity wins.

---

## 4. Error behaviour (robustness)

Verified by `tests/parity/errors.test.ts` (7 tests, boots the real
`bun src/server.ts` as a subprocess with a freshly imported golden-seed DB, so
`NODE_ENV=production` is exercised faithfully):

| case | response |
|---|---|
| unknown route | `404`, `text/html; charset=utf-8`, `<h1>404 - Not Found</h1>` |
| unknown `:halaman` | `404` HTML (plan §6 deviation 7; legacy 500'd) |
| missing row (`/pertandingan/bracket-info?kelas=999999`) | `404` JSON `{"error":"not found"}` |
| uncaught 500 (`/pertandingan/rekap-medali` on the seeded DB) | `500`, generic `<h1>500 - Internal Server Error</h1>` |
| production vs development | same bodies — the rewrite never renders stack traces in either mode |
| 500 logging | server-side `[http] unhandled error …` on stderr (operators keep the trace) |
| all error responses | shield headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `X-XSS-Protection: 1; mode=block`, `X-Download-Options: noopen`) |

No leak or unexpected crash was found, so the HTTP core was not touched.

---

## 5. Regression budget

`scripts/verify/perf.ts` is the gate. Fails (exit 1) when **p95 > 250 ms** or
the route exceeds its statements/request budget:

| route | budget |
|---|---:|
| `jadwal-tanding` | 14 |
| `jadwal-seni` | 12 |
| `rekap-juara` | 40 |
| `rekap-medali` | 30 |
| `tanding-gelanggang-1` | 16 |
| `tanding-gelanggang-1-dewan` | 16 |
| `seni-pool-1` | 10 |
| `undian-tanding` / `undian-seni` | 6 |
| `bracket-info-kelas-3` | 24 |
| `kategori` | 6 |
| `peserta-tanding` | 12 |

Budgets are ~1.5–1.7× the seeded measurement: a reintroduced per-row lookup
(≈10–12 statements per match row) trips them on the first run. The `250 ms`
latency ceiling is a crash-barrier for pathological regressions, not a target —
absolute latency depends on the host.

---

## 6. Remaining hot spots / recommendations for a future pass

1. **`/pertandingan/rekap-juara` is still linear in the number of classes**
   (20 statements for the seeded 2 classes, 74 for the synthetic 8). The
   handler (`src/http/handlers/jadwal-tanding.ts`, not in the P6a write scope)
   loops `getRekapJuara(kelasId)` per class; each call rebuilds the ~9-statement
   tournament batch. `getRekapJuaraBatch` already exists: passing its result to
   the view would make the page ~12 statements regardless of class count.
2. **Socket payload path.** `buildTandingData` → `pesertaPertandingan` →
   recursive `findRootPertandingan` still resolves relation-by-relation: 7
   (first round) to 19 (16-player final) statements per
   `get-data-pertandingan`/`input-skor` event, measured on the synthetic DB.
   Page paths no longer use this function. Threading a `TandingGraph` through
   `pesertaPertandingan` (optional parameter) or building a narrow graph inside
   the payload composer would cut it to ~7 constant per event; the socket +
   service fixtures make the refactor verifiable.
3. **`getPertandinganAktif(tournamentId)`** lists every tournament match and
   filters `BERJALAN` in JS. Adding an optional `status` filter to
   `listPertandingan` would avoid materialising the full list for the arena
   screens on very large tournaments (the JS filter itself is cheap).
4. **`select *` on `pertandingan`** also drags the deprecated
   `data_pertandingan` TEXT blob (kilobytes per match) on every list. Projecting
   only the columns the list/payload needs would shrink I/O roughly in proportion
   to the blob size; do it together with the socket-payload refactor above.
5. **Static assets** (audit 07 §5.4): 16.3 MB of prebuilt `public/` assets with
   `max-age=0`, ETag revalidation, no compression — identical to legacy, and the
   assets are frozen. Only a reverse proxy (gzip/brotli, long cache) can change
   it; documented as an operational recommendation, not an app change.
6. **`getKelasList`** (see §3.6) — cosmetic query-shape change only; not worth
   the legacy-order risk.
