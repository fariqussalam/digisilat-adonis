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

## Bug list

Found while porting. Not fixed on purpose.

- Medal recap throws a 500 when a kontingen is not in the tournament (`src/service/recap.ts`).
- The Seni pool admin page renders the "Hentikan Pertandingan" button twice.
- Reopening Edit Turnamen right after saving shows the old values until a reload (uncontrolled inputs keep the cached first render).
- The Seni kategori dropdown on Undian Seni has the placeholder "Pilih Kelas" (copied from Tanding).
- Schedule query params (`kelas`, `kategori`, `nomor_gelanggang`) have no validation.
