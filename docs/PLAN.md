# DigiSilat rewrite

This is the only project document. Update it in the same commit as the work. Delete anything that is no longer true.

## North star

An operator opens an empty app and runs a Pencak Silat tournament (Tanding and Seni) from registration to medal table. Judges, dewan and spectators see the right screen in their own browser, even after a refresh. The code is small enough for one person to read in an afternoon.

## Principles

1. **Port, don't fix.** Move behavior across as it is. When you find a bug, add it to the bug list below and keep porting. Fixing while rewriting is how we lost months.
2. **Delete first.** If something isn't needed to run a tournament, remove it. Git keeps history.
3. **Code over files.** Templates, brackets, seed data and spreadsheet layouts are TypeScript, not docx, xlsx, json or sqlite files.
4. **One way to do each thing.** One server, one API client, one table component, one dialog, one toast.
5. **Few tests, real ones.** Scoring, bracket, draw, live recovery, and one browser run of a full tournament. Run only the tests for what you changed.
6. **Ask before** adding auth, changing a competition rule, or deleting user data that isn't listed here.

## Target shape

```
src/
  native.ts          Bun.serve: Elysia API, Socket.IO, and the React pages (HTML import, no Vite)
  http/errors.ts     ApiError and the JSON error envelope
  routes/
    index.ts         Elysia API: error mapping and the route files below
    admin.ts         tournaments, kontingen, kelas, peserta, officials
    draw.ts          undian and bracket
    schedule.ts      jadwal tanding and seni
    match.ts         live tanding and seni (HTTP side)
    recap.ts         rekap, medals, Excel download
  handlers/          only routes with real logic (live start/stop, announce, token); simple routes are inline
  service/           rules by subject: tournament.ts, bracket.ts, draw.ts, tanding.ts, seni.ts, recap.ts
  db/schema.ts       one schema, one migration, seed.ts
  realtime/          Socket.IO live scoring
web/                 React + react-bootstrap + Eden client
```

- **Tournament in the path:** `/turnamen/:id/...` for every page and API route. No "active tournament".
- **No CSRF, no login, no basic auth** for now. Signed judge/display links stay. Run on a trusted network.
- **Uploads are frozen** (logo upload commented out) until the Rust FS integration.
- **Downloads** are built on request and streamed to the browser. Nothing is written to disk.
- **Printouts** (jadwal, bagan, rekap, match result per dewan) are React print pages; the operator uses Save as PDF. **Excel** is built in code with exceljs. No docx, no headless Chrome.
- **UI:** official `bootstrap` + `react-bootstrap`, no vendored CSS. Shared table component. A bracket renderer from an existing library.
- **Bracket:** standard single elimination with byes. **Draw:** shuffle and place, nothing clever.

## Where we are (2026-12-13)

Branch `rewrite/native-bun`. Bun + Elysia + SQLite (Drizzle) + Socket.IO + React (Bun HTML imports) works end to end. Tournament pages use `/turnamen/:tid` and their APIs use `/api/turnamen/:tid`. The tournament list and creation page are global. Routes are in `src/routes/<surface>.ts` with short handlers inline; the few with real logic are in `src/handlers/`; rules in `src/service/`. Flashwright browser tests cover tournament, registration, draw, schedule and live scoring.

Admin uses Bootstrap 5 and React Bootstrap. Arena screens still use Bootstrap 3 panels and glyphs, so Bun bundles the official 3.4.1 CSS separately. Only the styles are used. Drop the bootstrap-arena alias once the arena markup moves to Bootstrap 5.

The bracket lives on `pertandingan` itself: round 1 stores `peserta_merah_id`/`peserta_biru_id`, later rounds store `feeder_a_id`/`feeder_b_id`. Reads load a tournament's matches with one Drizzle relational query and follow feeders in memory (`service/bracket.ts`). The legacy `kualifikasi`/`eliminasi`/`settings` tables are gone. The schedule, Excel file and React bracket use the same single-elimination generator. Draw numbers set the seeds. For five entrants, seeds 1, 2 and 3 receive byes and 4 plays 5. Existing match records are left untouched. The old templates are in Git if historical pairings need inspection.

## Steps

Each step is one commit that leaves the app running.

- [x] One doc, delete old docs, legacy folder and unimportant tests.
- [x] Remove CSRF.
- [x] One Drizzle schema + one migration, `seed.ts`; delete `seed/*.sqlite` and the old `data/` database.
- [x] Freeze uploads; delete `public/uploads`.
- [x] Tournament in the path; drop the active tournament.
- [x] Bun serves the React pages directly (HTML import, no Vite, no build step). Hot reload is off: Bun's HMR breaks on TanStack Router's circular import.
- [x] Eden client everywhere; hand-written API client deleted. Typing gap left: `/participants/:type` returns one union for all types (screens cast).
- [x] `routes/` + `handlers/` + `service/`; drop `domain/` and `modules/`.
- [x] react-bootstrap + official bootstrap; one minified CSS per area (admin, live); keep only used assets.
- [x] Dialog/toast library; one shared table component.
- [x] Print pages for jadwal, bagan, rekap, match result; Excel in code; drop templates, docx, puppeteer.
- [x] Bracket: proper single elimination; bracket template in TS; bracket renderer library; simple draw.
- [x] One Flashwright run of a full Tanding + Seni tournament from an empty database.
- [x] README.
- [x] Cleanup (2026-12-13): no basic auth; realtime has no v2 layer; trivial handlers inline in routes; bracket on `pertandingan` read with Drizzle relations; dead exports, legacy comments and single-use types removed; category service rebuilt on one table map.

## Competition rules (2026-12-12)

The browser run in `e2e/full.e2e.ts` creates a tournament in an empty database, registers two Tanding athletes and one Tunggal performer, runs draws, creates schedules, starts both arenas, records a point, announces a winner, publishes a Seni score and checks both medal tables. It then disqualifies the performer and verifies the display after a refresh and the revised medal count.

**Open decision for S1.** The database stores each judge’s hukuman. There is no separate dewan penalty field. Confirm whether penalties should use points or incident counts, which judges count, and whether a shared first place is followed by second or third. The recap marks affected categories as provisional and withholds unresolved medals. Equal scores without hukuman share their place. A disqualification always removes the performance from medal consideration.


Tanding:
- T1. 5 entrants: hide the empty-vs-empty phantom match from schedule, numbering and printouts.
- T2. Reset Gelanggang clears arena and partai assignments only; winners, scores and statuses stay.
- T3. Judges can score anytime (no timer check); the dewan deletes wrong entries.
- T4. Announcing finishes a match. The winner can be corrected until the next-round match starts, then refused with a message. Advance exactly once.
- T5. Semifinal losers get bronze. 3 entrants: one bronze. 2 entrants: gold and silver, no crash.
- T6. Tab B submitting a draw after tab A locked it shows **Undian Dikunci**. An unsupported Excel size shows an error, not an empty file.

Seni:
- S1. Tie: fewer dewan penalties ranks higher; still equal shares the place. Second tiebreak is open.
- S2. Any judge's DIS removes the performer from ranking and medals; display shows Diskualifikasi.
- S3. Reset keeps the original behavior (clears pool and performer number; scores stay).
- S4. After publication, the display shows corrected scores live.
- S5. Build the Seni medal table from the ranking and include it in the kontingen recap.

## Database redesign (agreed 2026-12-13)

Why: the schema is a port of the old tables. Tanding and seni are duplicated at every level, the draw needs two tables with half-empty foreign keys, some columns cache derived values, seni scores are stored one number per row, and match numbers are text.

Target (Indonesian names):

```
tournament(id, nama, tempat, waktu, logo_1, logo_2, jumlah_gelanggang, jumlah_pool)
kontingen(id, tournament_id NOT NULL, nama)
jabatan, official                        tournament_id NOT NULL
kategori(id, tournament_id, nama, disiplin: tanding|tunggal|ganda|regu)
peserta(id, tournament_id, kategori_id, kontingen_id NULL, nama, tamu bool)
anggota_peserta(peserta_id, urutan, nama)                 seni members
undian(id, tournament_id, kategori_id, locked)            a draw; a category may have none
undian_peserta(undian_id, peserta_id, nomor)              unique(undian_id, nomor)
partai(id, tournament_id, kategori_id, undian_id NULL, ronde, nomor int, gelanggang,
       feeder_a_id, feeder_b_id, merah_id, biru_id, status,
       pemenang_id NULL, alasan NULL, skor_merah, skor_biru, timer_*, version)
penampilan(id, tournament_id, kategori_id, undian_id NULL, peserta_id, pool, urutan int,
           status, skor_akhir, diskualifikasi, timer_*, version)
nilai_partai(id, partai_id, juri_no, ronde, sudut, nilai, at)   append-only judge inputs
nilai_penampilan(penampilan_id, juri_no, lembar JSON, updated_at) one score sheet per judge
```

Rules:
- A free match (partai bebas) is a `partai`/`penampilan` with `undian_id` NULL. It always has a category. Its athletes are `peserta` rows; a guest athlete is a `peserta` with `tamu = 1` in that category. Guests are never drawn and never count in the recap.
- Stored data is either a judge input or the official result written once at SELESAI, never a cached calculation. Labels are derived from enums.
- Rows from different tournaments cannot be linked (NOT NULL tournament ids; composite keys where cheap).

Steps (each runnable; data on this branch is disposable, so the single migration is regenerated):
1. [x] Integer `nomor_partai`/`nomor_penampil`; drop `data_pertandingan`, `alasan_kemenangan_label`, `jadwal_*_generated` (now derived: a schedule exists when match rows exist); NULL instead of `'-'` for no winner; NOT NULL `tournament_id` on kontingen and jabatan. `data_pertandingan` was secretly recording "this match was started once", which locks the previous winner; that fact is now the `dimulai_pada` timestamp.
2. Timer columns on the match rows; drop `match_timer`.
3. Draw as `undian` + `undian_peserta` keyed by `peserta`; free matches.
4. Seni scores as one JSON sheet per judge.
5. Merge kelas/kategori_seni → `kategori`, pesilat/pesilat_seni → `peserta`, rename match tables.

Reversal: revert the branch commits; nothing is in production.

## Bug list

Found while porting. Not fixed on purpose.

- Medal recap throws a 500 when a kontingen is not in the tournament (`src/service/recap.ts`).
- The Seni pool admin page renders the "Hentikan Pertandingan" button twice.
- Reopening Edit Turnamen right after saving shows the old values until a reload (uncontrolled inputs keep the cached first render).
- The Seni kategori dropdown on Undian Seni has the placeholder "Pilih Kelas" (copied from Tanding).
- Schedule query params (`kelas`, `kategori`, `nomor_gelanggang`) have no validation.

## Code smells (review 2026-12-13)

Ranked by how much they cost to keep. Each is a candidate step. Line counts are approximate.

Data layer
1. **`db/repos.ts` (900 lines) is a wrapper per query.** About 35 functions have one caller and wrap a single Drizzle call (`setSeniKemantapan`, `setScoringRound`, `publishSeniScore`, …). Move the seni/tanding score writes into `service/seni.ts` and `service/tanding.ts`, call Drizzle directly, and keep only lookups that are reused.
2. **Hidden global database.** 142 functions take `database: Db = appDb()`. Routes pass the request's `db`; everything else silently uses the global. Make `db` a required first argument.
3. ~~`data_pertandingan` is a dead JSON column that still drives logic.~~ Marked deprecated in the schema, but `isBlankPertandinganData` reads it to decide whether a match has started (`service/tanding.ts`). Use `status` and drop the column. (fixed)
4. **`seni_penilaian` is an EAV table** (`kind` + `component` + value) with 7 kinds; every read re-folds rows into the payload (`service/seni-payload.ts`, 400 lines). Typed columns or one JSON score per judge would remove most of that file.
5. **`snapshots.ts` copies columns by hand** to build `kelas`/`kontingen`/`pesilat` snapshots. Drizzle `columns: {...}` in the relational query returns that shape directly.
6. **Two seeds.** `db/seed.ts` (raw SQL, hard-coded ids 5/6/10, used by tests) and `seedTournamentRecord` in `service/tournament.ts` (the "Data Contoh" button). Keep one, written with Drizzle.
7. ~~`nomor_partai` is TEXT~~ and sorts `"10" < "2"`, reproduced on purpose by a four-pass sort (`sortJadwalRows`). Store an integer. (fixed)

Errors and validation
8. **Seven custom error classes** (`BracketError`, `ScheduleError`, `UndianError`, `RekapMedaliError`, `PesertaInUseError`, `TournamentHasDataError`, `BracketExportError`) that services catch and remap to `ApiError`. Throw `ApiError` directly.
9. **Two failure styles.** `tanding.ts` returns `{ ok: false, status, error }` objects (4 places) while everything else throws. Pick throwing.
10. **Double response validation.** Services call `schema.parse(...)` (24 places) and Elysia validates the same response schema again. Keep Elysia's.
11. **Eight copies of `toId`/`asId`/`toInteger`/`parseIntOrNull`** across services. Routes already coerce ids with zod; most of these can go.
12. **Unvalidated query params** on schedule routes (`kelas`, `kategori`, `nomor_gelanggang` as free strings, already in the bug list) and string sentinels `'all'`/`'not_null'` passed into services.

Algorithms
13. **Bracket via string round-trip.** `getTemplateBagan` turns `drawStage()` into `"Undian:n"` strings, `mapMatchups` parses them back to draw numbers and then to pesilat ids (`service/bracket.ts`). Build matches straight from `drawStage()` slots.
14. **Single-match reads load the whole class.** `prosesPertandingan` and the live payload load every match of the class to resolve one row's sides. Fine at tournament size, but the live payload runs on every score; cache per request or walk feeders with a recursive CTE if it shows up.
15. **`getPertandinganList` loads all of a tournament's matches and filters in JS** for the venue filter. Acceptable now; note it if tournaments grow.

Realtime
16. **`realtime/router.ts` is 840 lines** with one generic dispatcher plus per-event handlers. Split by event group (scoring, timer, lifecycle, seni) or move the mutations into services and keep the router as auth + dedupe + dispatch.
17. **Version bumps in two places.** `updatePartai` increments `version` itself; live mutations use `bumpMatchVersion`. One helper.

Frontend
18. **Seni judge/dewan screens are near-copies.** `SeniJuriTunggal`/`Regu`/`Ganda` (~570 lines each; Tunggal vs Regu differ in ~290 lines) and `SeniDewanTunggal`/`Regu` (~180 differing lines). One screen with a per-discipline config.
19. **Two Bootstrap versions** (3.4.1 for arena screens, 5 for admin). Port arena markup to Bootstrap 5 and drop `bootstrap-arena`.
20. **Wire types duplicated.** `shared/live.ts` declares interfaces (`NilaiWire`, `TandingPayloadWire`, …) next to zod schemas for the same shapes. Derive the types with `z.infer`.
21. **`/participants/:type` returns one union** and screens cast (already noted above). Split into three routes or type by param.

Tests
22. **`tests/realtime/server.test.ts` is 1,270 lines.** The principles ask for few, real tests; keep scoring, dedupe, auth and recovery cases and drop the rest.

