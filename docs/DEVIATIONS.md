# Deviation register — Bun rewrite vs legacy AdonisJS app

Every intentional difference between the rewrite and the frozen legacy behaviour,
with rationale, observable impact and the verification that pins it. This register
was written while the legacy UI was still rendered by Edge; after the 2026-12-11
React cutover (`docs/REACT_FULL_MIGRATION.md`) **rendered DOM is no longer
byte-identical** and the HTTP-HTML/screenshot parity suites are retired. The
behavioural contract below — URLs, form field names, redirects, JSON/socket
payloads, export filenames — is still frozen and is what
`scripts/verify.sh` (service/socket/DB parity) plus `bun test` pin today.
Entries are either security fixes, documented legacy bug fixes, or error-state
improvements.

Legend: **[S]** security · **[D]** data integrity · **[B]** legacy bug fix ·
**[E]** error-state · **[V]** visible behaviour change · **[O]** operational.

---

## 1. Security hardening

| # | Legacy | Rewrite | Class |
|---|---|---|---|
| S1 | `GET /file/download?filename=…` streamed **any file on disk** (`.env`, the SQLite DB, absolute paths). | Only basenames inside `exported/` and `public/uploads/` are served; traversal/absolute/`.`-segments → 404. Same URL, same query parameter, same download flow. | [S] |
| S2 | PDF export loaded a **client-supplied absolute URL** into Chromium (SSRF, metadata IPs, `file:`, `javascript:`). | `printed_url` must be a same-origin path or the app's own origin; anything else → 400. The scoring screens' own URLs still work. | [S] |
| S3 | Winner announcement redirected to the client-supplied `url` form field (open redirect). | Same-origin relative paths only; otherwise `/`. | [S] |
| S4 | GET is unprotected by CSRF while 9 GET routes mutate state (links in the UI). | The same 9 routes still work from plain `<a href>` (the React draw screens still link to `/undian/lock`), but a same-origin guard (`Sec-Fetch-Site` / `Origin` / `Referer`) rejects cross-site requests with 403. Converting them to POST+CSRF is tracked as remaining work. | [S] |
| S5 | No authentication anywhere. | Unchanged by default (the product has no login). An optional `APP_BASIC_AUTH=user:pass` gate is enforced when set (401 + `WWW-Authenticate`, constant-time compare, no markup change); it covers pages, static files and `/api/v2`, but **not** `/socket.io/*` (H3). Backlog in `docs/SECURITY.md`. | [V] off |

## 2. Data integrity

| # | Legacy | Rewrite | Class |
|---|---|---|---|
| D1 | Scoring was a read-modify-write of one `data_pertandingan` JSON blob per socket event; concurrent judges **lost points** (last write wins). | Scores are normalised rows (`tanding_penilaian`, `seni_penilaian`) written in transactions; the legacy JSON payload is composed on read. A 10-way concurrency test proves no lost entries. | [D] |
| D2 | Socket broadcasts went to the *connection's* room; `refresh-pertandingan` substring-matched room names (an id `12` also refreshed `tanding-123`, and short ids matched raw socket ids). | Broadcasts target the room of `data.pertandinganId`; refresh matches exact `<type>-<id>` room names. Single-screen behaviour is unchanged. | [D] |
| D3 | FK constraints declared but never enforced (`PRAGMA foreign_keys=0`), 6 dangling rows from a hard-deleted tournament. | STRICT tables, real FKs with CASCADE, `foreign_keys=ON`; the importer drops the 9 documented dirty rows and records them in `data/migration_report.json`. Legacy ids of surviving rows are preserved verbatim. | [D] |
| D4 | `alasan_kemenangan` free text with inconsistent casing and a typo (`"Menang Teknk"`), unknown strings. | Canonical enum + original label column; the raw label is still rendered exactly as before (`"Menang Teknk"` stays visible). | [D] |
| D5 | One active tournament not enforced (application-level only). | Partial unique index guarantees at most one `is_active = 1`; activation is transactional. | [D] |
| D6 | Redrawing kept stale `peserta_undian` rows and did not clear a generated bracket; a locked draw could be modified. | Redraw replaces the rows atomically and refuses to modify a locked draw. | [D] |
| D7 | Bracket rows were generated non-atomically (an orphan `pertandingan#11` proves it). | Generation runs in one transaction and sets `jadwal_generated` only after commit. | [D] |
| D8 | `foreign_keys` was off, so deleting a kategori left participant/draw rows pointing at a missing id (silent corruption). The Bun rewrite's cascade then deleted those participants, their draws and scores with one click. | A referenced kategori (`KONTINGEN`, `KELAS`, `SENI`, `JABATAN`) is not deleted: the new API answers `409 CONFLICT` and the legacy delete handler returns the same message, so an operator must remove participants first. Unreferenced categories still delete normally. See `KategoriInUseError` and `tests/modules/categories.test.ts`. | [D][V] |
| D9 | `foreign_keys` was off, so deleting an athlete left a dangling `peserta_undian` row; the Bun rewrite's cascade instead deleted the draw slot while bracket matches still referenced it (broken bracket). | A participant already placed in a draw (`peserta_undian`, `anggota_seni`) is not deleted: the API answers `409 CONFLICT` and the legacy delete handler returns the same message. Undrawn participants and officials still delete. See `PesertaInUseError` and `tests/modules/participants.test.ts`. | [D][V] |

## 3. Legacy bug fixes (no visible change on normal paths)

| # | Bug | Fix |
|---|---|---|
| B1 | `getTipeSeni` comma-operator (`else if (s.include(nama), 'ganda')`) collapsed type detection to `ganda`. | Uppercase `jenis` is authoritative, then a corrected name sniff. Seeded categories render identically. |
| B2 | `isBlank('{}') === false`, so seeded `pertandingan_seni` rows with `'{}'` could never initialise or be scored. | `'{}'`/`''`/NULL are treated as uninitialised; a Mulai/Hentikan cycle initialises them. Their *read* payload is still the exact legacy broken shape. |
| B3 | `moment` was required but not declared in `package.json`; `TournamentController.seed`'s catch referenced an undefined `e` (never rolled back). | Rewritten with `Temporal`-free helpers and a correct transaction/rollback. |
| B4 | `prosesPertandingan` wrote BYE winners to the DB during a GET (side effect on read). | BYE results are derived on read only. |
| B5 | `getPertandinganStatus` returned `undefined` for unknown statuses, so templates threw. | Unknown statuses map to `Belum Dimulai` (same label map). |
| B6 | `bracket-info` null-dereferenced for a class whose category was deleted (kelas 5 with the cleaned data). | Returns the legacy partial payload with 200 instead of a 500. |
| B7 | `getNilai` 500'd on unstarted matches (`JSON.parse(null)`). | Unstarted matches report zero ties like the legacy intended. |
| B8 | Mass registration iterated a single `nama` **string character by character**, inserted without awaiting, and lacked returns after "kontingen not found". | One row per submission, awaited inserts, correct redirects. |
| B9 | Logo update relied on Lucid skipping `undefined` attributes to keep an existing logo. | Explicit keep/upload/NULL semantics (same observable result). |

## 4. Error-state improvements (never reached by the happy path)

| # | Legacy | Rewrite |
|---|---|---|
| E1 | Missing/invalid `:halaman` interpolated into the view name → 500 (or worse). | Whitelist `dewan\|display\|juri\|timer`; unknown → 404. |
| E2 | Missing peserta/tournament/pertandingan row → template 500 (`null` member access). | 404 for missing rows, 302 `/tournament` when no tournament is active. |
| E3 | `NODE_ENV=development` shipped: stack traces to the browser. | Production mode returns the legacy-shaped error page and logs server-side only. |
| E4 | `rekap-medali-seni` route always 500s (view `rekap/rekap-medali-seni.edge` does not exist). | Returns 501 with a documented message (plan §6 #6); no existing page changes. |

## 5. Visible-behaviour deviations (reviewed and accepted)

| # | Legacy | Rewrite | Why accepted |
|---|---|---|---|
| V1 | Seni `pengumuman-skor` (publish) left `status = BERJALAN`, so the jadwal list kept showing a start button and never marked the performance done. | Publish sets `status = SELESAI`; the seni match pages still resolve the newest published match so open dewan/display/juri screens keep working. | The legacy status never transitioned; the fix is the intended semantics and only affects post-publish state. |
| V2 | Ganda disqualification was stored in the JSON but the shared composer dropped it for ganda. | The DIS flag reaches the payload and the display. | Fixes a broken judge action; no other page changes. |
| V3 | Seni pages never passed `current_url`, so `printed_url` was empty and **Export to PDF was broken**. | `current_url` is passed (full path+query), so seni PDF export works. | Hidden-input value change only; the sweep masks and labels it `accepted-deviation: seni-current-url`. |
| V4 | Tanding winner announcement did **not** set `SELESAI`. | Deliberately preserved (no change). | The gelanggang/dewan screen resolves only `BERJALAN` matches; setting `SELESAI` would 404 the page right after submitting the announcement. |
| V5 | `Content-Disposition` was unquoted and malformed for filenames containing spaces. | Quoted filename + RFC 5987 `filename*`; the visible filename is the same. | Correctness; no consumer depended on the broken header. |
| V6 | The `url` view global was path-only (query string excluded) — confirmed against the oracle. | The Edge `url` global no longer exists; the rewrite passes the printed page's full path+query as `current_url` (needed by PDF export) and the SPA builds its own same-origin URLs. The old `tests/views/url-global.test.ts` was retired with the renderer. |

## 6. Operational deviations

| # | Legacy | Rewrite |
|---|---|---|
| O1 | Node 14 / AdonisJS 4.1 (EOL), `npm install` builds native `sqlite3`, downloads Chromium for puppeteer, and depends on the typosquat `pupeteer@0.0.1`. | Bun 1.4 + `bun:sqlite` (no native build), `puppeteer-core` against a Chromium supplied by the image/env; the typosquat dependency is gone. |
| O2 | Assets served by Adonis static middleware with `mime@1.4.1`. | Same URLs, same content types (`text/javascript` for `.js` as legacy emitted `application/javascript`), ETag/304, `Cache-Control: max-age=0`; dotfiles and traversal are refused. |
| O3 | `public/` 16.3 MiB of prebuilt, source-less bundles (`app.js`, `datatables.js`, `app.css`) served verbatim. | The CSS/font/image trees are still served verbatim from `public/`; the jQuery/DataTables/select2/live-screen **JavaScript** (110 files, 5.15 MB) was deleted at the React cutover and `web/dist` is built by Vite (`bun run web:build`). |
| O4 | Migrations via `node ace migration:run` against a committed DB that was one migration behind. | Drizzle migrations + an importer that always produces the current schema; the committed legacy DB and the golden migrated seed both import identically. |

---

## Not deviations (verified identical)

* Every URL, route name, redirect target (302, never 303), form field name, JSON
  response shape, socket event name/payload/room, export filename, and the CSS /
  font / image bytes under `public/`.
* Timestamps are written/rendered as `YYYY-MM-DD HH:mm:ss` in Asia/Jakarta.
* The dead `flash` UI stays dead; no new alerts appear.
* The legacy "no active tournament" state is preserved as a client-side notice
  (the Edge `Turnamen : undefined` badge quirk was retired with the renderer).

After the React cutover the following legacy expectations no longer apply and
are **not** deviations to chase: byte-identical HTML, the 46 Edge templates,
the prebuilt `app.js`/`datatables.js` bundles, and the `tests/views/*` parity
suite (all removed in `docs/REACT_FULL_MIGRATION.md`).
