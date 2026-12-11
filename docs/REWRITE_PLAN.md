# DigiSilat — Full Rewrite Plan (Bun + SQLite)

> **Status: historical.** This plan describes the backend rewrite, which is
> complete (tag `v1.0.0`, 2026-12-11). Its "frozen UI" contract was retired by
> `docs/EVOLUTION_PLAN.md` and the Edge renderer/jQuery assets were removed in
> `docs/REACT_FULL_MIGRATION.md`. Read it for the runtime decisions (D1–D9) and
> the parity methodology; the UI contract sections are superseded.

Status: **approved plan, execution starts at Phase 0**
Branch: `rewrite` · Base: `master` @ `5ab4049`
Audit evidence: `docs/audit/01..08` (≈4,900 lines, 8 subsystem audits)
Oracle: `legacy/harness/` + `legacy/fixtures/` (61 byte-stable golden fixtures)

---

## 0. TL;DR

Rewrite the AdonisJS 4.1 / Node / Lucid / Edge / Socket.IO 4 backend as a **Bun 1.4 + TypeScript + ElysiaJS + `bun:sqlite` + Drizzle** application. The **rendered UI must stay the same**: the 46 Edge templates, `public/` assets (prebuilt, source-less bundles), form field names, URLs, redirects, JSON/socket payloads and generated file names are treated as a frozen public contract and verified byte-for-byte against the legacy oracle.

Two runtime spikes already de-risk the hard parts:

| Risk | Spike result |
|---|---|
| Edge templates renderable on Bun | ✅ `edge.js@1.1.4` renders `resources/views/index.edge` under Bun 1.4.5 (same engine as legacy ⇒ same escaping/whitespace semantics) |
| Socket.IO on Bun without touching 20 client modules | ✅ `socket.io@4.8.4` + `@socket.io/bun-engine@0.1.2` via `io.bind(engine)`; query handshake, rooms and emits verified with `socket.io-client@4.1.3` (legacy production client is 4.1.2, protocol v5) |
| Elysia + Socket.IO on one port | ✅ one `Bun.serve` routes `/socket.io/*` to the engine and everything else to Elysia |
| Exports on Bun | ✅ `exceljs`, `easy-template-x`, `puppeteer-core` install & load; Playwright Chromium present at `~/.cache/ms-playwright/chromium-1228` |
| Legacy oracle | ✅ boots unmodified on `node:14-buster` in Docker; 19 HTTP pages + service JSON + socket scenarios + seed DB captured deterministically |

What we deliberately **do not** preserve: security holes (`/file/download` arbitrary read, PDF SSRF, open redirect), the three broken/dead features listed in §6, and crash-on-missing-data behavior. Each deviation is enumerated in §6 with UI impact.

---

## 1. What the system is (audit digest)

DigiSilat is a **Pencak Silat tournament management system**: an admin CMS (tournaments → classes → participants → draws → schedules → recaps) plus **live scoring screens** (juri / dewan / timer / display / admin) driven by Socket.IO, for two disciplines:

* **Tanding** (fight): single-elimination brackets, 3 scoring rounds, 5 judges, winner announcement, medal recap.
* **Seni** (artistic: tunggal / ganda / regu): 5 judges, drop-high/drop-low aggregate, manual score publication, pool scheduling (medal recap for seni is *not implemented* in legacy).

Scale of the legacy code:

| Area | Size |
|---|---|
| HTTP surface | 73 route registrations / 9 controllers / 58 view route-names |
| Domain services | 8 services, 2,800 LOC (bracket generation, scheduling, scoring, recaps) |
| Data | 17 tables, 26 migrations, 2 JSON-blob columns that act as the de-facto domain model |
| Views | 46 Edge templates, 3,283 LOC; 2 layouts stacks (AdminKit/Bootstrap 5 + Bootstrap 3) |
| Client | `public/js/digisilat-admin.js` (874 LOC) + 20 scoring modules + 1.6 MB source-less `app.js` bundle + 1.0 MB `datatables.js` |
| Realtime | 17 client→server events, 5 server→client events, room = `${query.type}-${query.pertandinganId}` |
| Exports | XLSX bracket (exceljs + template), 4 DOCX (easy-template-x + templates), PDF (puppeteer), uploads |

Legacy quirks that shape the rewrite (all verified with `path:line` in the audits):

* **No auth/RBAC at all** — groups commented out, `users` table empty, no login.
* **Session/flash never written** — `flash.message`/`flash.error` UI is dead code.
* **CSRF is method-based only** — 9 state-changing GET endpoints; GETs are unprotected.
* **No request validation anywhere**; `halaman`/`type` params are interpolated into view names.
* **Two "ronde" concepts** collide (bracket round vs scoring round); `jenis` is materialised twice.
* **Scores live in one JSON text column**, read-modify-written per socket event ⇒ concurrent judges lose points.
* **Templates in DB** (`settings.TEMPLATE_BAGAN`, `TEMPLATE_TANDING`) with no writer; missing rows ⇒ 500.
* **Committed DB is one migration behind** (`undian.is_locked`), 6 dangling FKs from a hard-deleted tournament.
* `getTipeSeni` comma-operator bug collapses seni type detection to `ganda` unless `jenis` is exact uppercase.
* `rekap-medali-seni` renders a **non-existent view** (always 500).
* `TandingService.getPoinPertandingan` / `getInfoRonde` / `DTO/RespPertandingan` are dead code.

---

## 2. Target architecture

```
Bun 1.4 (TypeScript, strict)
├── Bun.serve ─────────────────────────────────────────────┐
│   ├─ /socket.io/*  → socket.io 4.8 + @socket.io/bun-engine│  (legacy wire protocol kept)
│   └─ everything    → ElysiaJS                             │
│                        ├─ static: /public, /uploads       │
│                        ├─ middleware: cookie/CSRF, active │
│                        │   tournament, empty-string→null  │
│                        ├─ route table (URLs unchanged)    │
│                        ├─ Edge view adapter (edge.js)     │
│                        └─ domain services                 │
└── bun:sqlite ── Drizzle ORM ── migrations ── importer     │
```

### 2.1 Decisions (with rationale)

| # | Decision | Rationale / alternative |
|---|---|---|
| D1 | **ElysiaJS** on `Bun.serve` | Bun-native, fast, tiny plugin surface (`@elysiajs/static`). Alternative Hono was rejected only because Elysia's typed context + `Bun.serve` escape hatch is enough and the team already uses it. The route table is hand-written anyway (legacy URLs are the contract). |
| D2 | **Templates unchanged**, rendered by a thin adapter over **`edge.js@1.1.4`** | Same engine ⇒ byte-identical HTML by construction (verified). Removes a 3,283-line port with subtle whitespace/escaping risk. The engine is isolated in `src/views/` behind one interface; the conformance suite makes it replaceable by a home-grown Edge-subset compiler later (documented fallback). Only the 8 + 3 helpers are re-implemented: `route()`, `style()`, `script()`, `csrfField()`, `csrfToken`, `url`, `range`, `lowerCase`, `$loop`, plus `@layout/@section/@include/@each/@if` provided by the engine itself. |
| D3 | **Socket.IO 4.8 via `@socket.io/bun-engine`** | Keeps all 20 client modules and the 4.1.2 client bundle untouched; verified end-to-end on Bun. Fallback B (only if the engine proves unstable): raw WebSocket + a compat shim exposing the same client API, rewriting the 20 modules. |
| D4 | **`bun:sqlite` + Drizzle ORM**, normalised schema, WAL, `foreign_keys=ON`, STRICT tables | Real FKs/CHECKs/unique indexes fix the data hazards. **Legacy JSON payloads are derived on read** (`src/domain/payloads/`), never served from a stale blob. Scores normalised into rows ⇒ transactions fix the lost-update race. |
| D5 | **Keep the legacy HTTP contract**: URLs, methods (incl. GET-side-effect routes), route names `Controller.action`, 302 redirects, form field names, JSON shapes, file names, content types | 83 `route()` call sites and 874 LOC of hand-written JS + 20 client modules depend on it. Changing any of these turns "backend rewrite" into "UI rewrite". |
| D6 | **CSRF kept**, session reduced to a signed cookie holding the CSRF secret | Forms already contain `_csrf` (16 forms) and admin JS reads `.wrapper[data-csrf]`. Double-submit token, `SameSite=Lax`, plus same-origin `Sec-Fetch-Site`/`Referer` check for the 9 GET-side-effect routes (this is the *only* way to secure them without touching the HTML). |
| D7 | **No auth** (parity), but optional env-gated Basic Auth (`APP_BASIC_AUTH=user:pass`, default off) and a documented security backlog | Adding login/RBAC would require new pages ⇒ UI change. Out of scope by design. |
| D8 | **Exports unchanged**: exceljs + `templates/template-bagan-digisilat.xlsx`, easy-template-x + 3 DOCX templates, PDF via `puppeteer-core` driven by the Playwright Chromium | Byte/structural parity tests; Chromium path via `CHROMIUM_PATH` with `chromium`/`google-chrome` fallback. Filenames and endpoints preserved. |
| D9 | **Repo layout**: root becomes the Bun app; legacy Adonis app moves to `legacy/`; `public/`, `templates/`, `resources/views/` stay at root unchanged | One unambiguous app; oracle harness points at `legacy/`; the frozen UI assets stay exactly at their URLs. |

### 2.2 Repository layout (after Phase 0)

```
/                          Bun app root
├── package.json  bunfig.toml  tsconfig.json  .env.example  Dockerfile  README.md
├── src/
│   ├── server.ts            Bun.serve: socket.io engine + Elysia
│   ├── app.ts               Elysia app, middleware, static mounts, error pages
│   ├── config.ts            env + paths + constants (rounds=3, judges=5…)
│   ├── routes.ts            single source of truth: method/path/name/handler
│   ├── http/                csrf, cookies, view render, redirect, download, flash
│   ├── views/               edge.js adapter + helpers + route-name registry
│   ├── db/                  schema (Drizzle), client, migrate runner, importer, seed
│   ├── domain/              tournament, kategori, peserta, official, undian, bracket,
│   │                        jadwal-tanding, jadwal-seni, tanding-live, seni-live,
│   │                        rekap, payloads/ (legacy JSON composers)
│   ├── realtime/            socket.io server + 17 event handlers (+ rooms, refresh)
│   ├── exports/             xlsx.ts, docx.ts, pdf.ts
│   └── static/              static file responses (content types/headers)
├── resources/views/         UNCHANGED 46 Edge templates (the UI contract)
├── public/                  UNCHANGED 16.3 MiB assets (two visual stacks)
├── templates/               UNCHANGED docx/xlsx source templates
├── exported/                runtime export output (gitignored content, dir kept)
├── data/                    runtime SQLite DB (gitignored)
├── legacy/                  legacy Adonis app (moved; oracle/reference only)
├── legacy/fixtures/         committed golden fixtures (61 files)
├── legacy/harness/  oracle harness (docker node:14)
├── scripts/verify/          parity suites (http/services/socket/screenshots/db)
├── drizzle/                 generated migrations
├── docs/audit/              the 8 audits
└── docs/REWRITE_PLAN.md     this file
```

---

## 3. Frozen contracts (what "UI stays the same" means)

These are the acceptance surface; parity tests assert them.

1. **HTML**: for every GET route with an active tournament, the response body equals the legacy fixture after normalising only: CSRF token values, `Set-Cookie`, socket ids, generated timestamps (`tanggal_pertandingan`, `updated_at`, epoch filenames) and randomised draw orders (deterministic RNG injected in tests). **Same engine ⇒ no whitespace normalisation is allowed**; a mismatch is a bug.
2. **Assets**: `public/` byte-identical, same paths, same `Content-Type` (`mime@1.x` mapping: `.js` → `application/javascript`, `.css` → `text/css`, fonts/images as legacy), same cache semantics. The 1.6 MB `app.js`, 1.0 MB `datatables.js`, `css/app.css` and the Bootstrap-3 `/pertandingan/**` stack are **never rebuilt** (no source exists).
3. **Routes**: identical paths and methods; route names remain `Controller.action`; both GET+POST accepted for `bracket-info`, `rekap-juara`, `rekap-medali`, `rekap-medali-seni`; GET-side-effect routes keep working from plain `<a href>`.
4. **Redirects**: HTTP **302** to the exact legacy targets after every mutation (list in `docs/audit/01-http-routes.md` §13.2).
5. **Forms**: every `name`, `type`, `required`, select population and hidden `_csrf` field identical; bulk rows still post repeated `nama[]`/`kelas[]`/`kategori[]`.
6. **JSON endpoints**: byte shape preserved (`{success:true}`, `{filename:…}`, `{juri_seri:[…]}`, bracket object).
7. **Realtime**: event names, handshake query keys, room naming, payload schemas and broadcast semantics preserved, minus the bug fixes in §6.
8. **Exports**: endpoints, generated filenames (`exported/Bagan-<turnamen>-<kelas>-<YYYYMMDDHHmmss>.xlsx`, `jadwal-tanding-<epoch>.docx`, `jadwal-tanding-gelanggang -<n>-<epoch>.docx`, `pool-<n>.docx`, `jadwal-seni.docx`), template placeholders and sheet/layout structure preserved. Content-Disposition is modernised to quoted + `filename*` (documented deviation).
9. **Data**: legacy ids preserved verbatim on import (gaps included) so stored JSON snapshots and exports still resolve; `settings` templates carried over; `data_pertandingan` payload shape identical field-for-field.
10. **Timestamps**: `YYYY-MM-DD HH:mm:ss` in the app's local timezone (Asia/Jakarta) exactly as legacy wrote them.

---

## 4. Data plan

### 4.1 Schema (new, cleaned)

16 tables (see `docs/audit/02-data-model.md` §10.2 for the full DDL):

* Keep: `tournament`, `kelas`, `kategori_seni`, `kontingen`, `jabatan`, `pesilat`, `pesilat_seni`, `anggota_seni` (finally used: ganda=2 / regu=3 members), `officials`, `settings`, `undian`, `peserta_undian`, `pertandingan`, `pertandingan_seni`.
* Replace the `kualifikasi`/`eliminasi` pairing with explicit bracket columns on `pertandingan` (`round`, `slot`, `feeder_a`, `feeder_b`, `peserta_merah_id`, `peserta_biru_id`) while **keeping** `kualifikasi`/`eliminasi` as compatibility views/rows if a fixture needs them.
* Add `tanding_penilaian` (match_id, juri_no, round, corner, indicator, value, label) and `seni_penilaian` (match_id, juri_no, kind, component, value, label).
* Add `is_locked`, `status` (CHECK-enumerated), `alasan_kemenangan` (CHECK-enumerated + `LAINNYA`), `skor_akhir` → INTEGER/REAL.
* Indexes for every hot path; partial unique index for a single active tournament; UNIQUE `(tournament_id, nama)` on master tables; UNIQUE `(undian_id, nomor_undian)`.
* Data cleanup before import (audit 02 §9): 6 dangling `tournament_id=3` rows, `kelas#1`, `kategori_seni#16`, `pesilat#2`, `pertandingan#11`.

### 4.2 Compatibility layer

`src/domain/payloads/` composes the exact legacy JSON from normalised rows:

* `tandingPayload(matchId)` → `{id, ronde, merah{biru{…pesilat with kelas+kontingen}}, kelas, nomor_partai, pemenang:"-", dewanJuri:{"1".."5":{nama,nomorJuri,penilaian:[{sudut,ronde,indikator,nilai,nilaiString}]}}, skor_merah?, skor_biru?, alasan_kemenangan?, updated_at?}`
* `seniPayload(matchId)` → the TUNGGAL/REGU vs GANDA juri trees with `skor_akhir` subtree.

These composers are the single place where legacy shape is encoded, unit-tested against `legacy/fixtures/services/*.json` and `legacy/fixtures/socket/*.json`.

### 4.3 Migration / import

`bun run db:import --from legacy/database/digisilat.sqlite` (or `seed/digisilat.seed.sqlite`):

1. apply pending legacy migration (`is_locked`) conceptually during import,
2. normalise enums (`"Menang Teknk"` → `MENANG_TEKNIK` + label map), booleans → 0/1,
3. map `data_pertandingan` blobs into score rows (tanding + seni), preserving ids and the `updated_at`,
4. cleanup + FK validation, then `PRAGMA foreign_key_check` must be empty,
5. write a `migration_report.json` (rows in/out, dropped rows, normalisations).

A `bun run db:seed` fixture command resets `data/digisilat.sqlite` from the golden seed for repeatable tests.

---

## 5. Request pipeline mapping

| Legacy | New |
|---|---|
| `Adonis/Middleware/BodyParser` | Elysia `parse` (form/multipart 20 MB, 10 MB per file, images only) |
| `Adonis/Middleware/Session` | `src/http/session.ts`: signed cookie (`APP_KEY`, HMAC-SHA256 via WebCrypto), value = CSRF secret |
| `Adonis/Middleware/Shield` | `src/http/csrf.ts` (double-submit, `_csrf` field / `x-csrf-token` header) + same-origin guard for GET-side-effect routes; security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, …) |
| `AuthInit` | not needed (no auth) |
| `ConvertEmptyStringsToNull` | same transform on form bodies |
| `TournamentHelper` | request-scoped `activeTournament` + `view.share({activeTournament})`; `null` handled gracefully (redirect `/tournament` with flash) instead of 500 |
| `Adonis/Middleware/Static` | `src/static/` (path traversal + dotfile guards, legacy content-types, ETag/304) |
| `Adonis/Middleware/Cors` | same `origin:false` behavior (no CORS headers) |
| Edge View provider | `src/views/` adapter (edge.js + helpers + route registry) |
| Ace `migration:run` | `bun run db:migrate` (Drizzle) |
| `server.js` preload `start/socket` | `src/realtime/` attached in `src/server.ts` |

---

## 6. Deliberate deviations (and the UI impact)

> **Canonical register: `docs/DEVIATIONS.md`** (security, data-integrity, bug-fix,
> error-state, visible-behaviour and operational deviations, each with rationale
> and the test/sweep that pins it). The table below is the short version.
> The live sweep treats the only UI-visible HTML deviation (seni `current_url`)
> as an explicitly labelled `accepted-deviation`, never as a failure.

| # | Legacy behaviour | New behaviour | UI impact |
|---|---|---|---|
| 1 | `GET /file/download?filename=…` streams any file on disk | Only `exported/*.xlsx\|.docx\|.pdf` and `public/uploads/*` by basename | none (export flow unchanged) |
| 2 | PDF export loads any user-supplied absolute URL (SSRF) | Only same-origin `/…` paths accepted | none |
| 3 | `pengumumanPemenangBaru` redirects to any `url` form value (open redirect) | Relative same-origin paths only, else `/` | none |
| 4 | Race: concurrent judges lose score entries (read-modify-write JSON) | Transactional inserts; broadcast after commit | none visible; lost scores no longer happen |
| 5 | Broadcast to the *connection's* room; `refresh-pertandingan` substring-matches room names | Broadcast to `data.pertandinganId`'s room; exact room match for refresh | none in single-tab; fixes cross-room reloads |
| 6 | `rekap-medali-seni` route 500s (missing view) | Implement the missing seni medal recap by reusing the existing `rekap/rekap-medali.edge` markup (a new additive template only, no existing page touched); if implementation would change any existing page, return a documented 501 instead | none — additive route that is broken today |
| 7 | Missing/invalid `:halaman` ⇒ 500; no active tournament ⇒ 500 | Whitelist `dewan/display/juri/timer`; 404 for unknown; redirect/flash when no active tournament | error states only |
| 8 | `Content-Disposition` unquoted (broken for names with spaces) | RFC 5987 quoted + `filename*` | none |
| 9 | `format` bugs: `getTipeSeni` collapse, `isBlank('{}')`, `moment` undeclared, `seed` `ReferenceError` | Fixed correctly | none on normal paths |
| 10 | No auth | none (optional Basic Auth via env) | none |

Everything the UI does **on the happy path** must remain identical. Any deviation above that turns out to affect a rendered page is rejected in code review.

---

## 7. Verification strategy

Four independent oracles, all driven by the committed fixtures:

1. **HTTP HTML parity** — boot the new app on `seed/digisilat.seed.sqlite`, request the 19 captured routes (+ extend to all 73), normalise CSRF/timestamps, diff against `legacy/fixtures/http/<slug>/body.html`. `scripts/verify/http-parity.ts`. Targets: 0 diff.
2. **Service-level parity** — re-run the 9 service scenarios (`tournament-list`, `kategori-list`, `kelas-list`, `kontingen-list`, `pertandingan-list`, `tanding-pertandingan-data-13`, `seni-pertandingan-data-5`, `rekap-juara-kelas-3`, known-error `rekap-medali`) in-process and deep-equal the JSON fixtures.
3. **Socket parity** — replay the 6 socket scenarios (`tanding-get-data`, `input-skor`, `kontrol-ronde`, `timer-command`, `refresh-pertandingan`, `seni-get-data`) against the new server with `socket.io-client@4.1.3` and compare emitted payloads; add a concurrency test (10 parallel `input-skor`) proving no lost updates.
4. **Visual regression** — Playwright (`mcr.microsoft.com/playwright:v1.61.1-noble` or local cached Chromium) screenshots of every page for legacy vs new, desktop + 1366×768 arena layout; pixel diff threshold documented per page.

Plus:

* **DB parity**: import seed → row counts + sampled rows + `foreign_key_check` + `integrity_check` must match `legacy/fixtures/db/seed.json`.
* **Export parity**: regenerate XLSX/DOCX for the same inputs, unzip and compare normalised XML (sans timestamps); PDF: compare page count/orientation and text extraction.
* **Unit tests** (`bun test`): bracket generation across 2..19 and 20+ participants, bye placement, scheduling distribution, tanding scoring/winner propagation, seni formulas (fixtures: tunggal total 456, ganda total 216), rekap medal ordering/ties, enum/label maps.
* **Smoke**: `docker build` + run on a fresh volume, import, hit every route.

`scripts/verify.sh` runs 1–4 and unit tests; exits non-zero on any mismatch. It is the gate for every phase.

---

## 8. Work breakdown (phases → agent tasks)

> Every phase ends with `scripts/verify.sh` green for the surface it covers. Write scopes are disjoint per task (see team board).

### Phase 0 — Groundwork & spikes (blocking)
| Task | Owner | Scope | Exit criteria |
|---|---|---|---|
| P0.1 Move legacy app to `legacy/`, re-point harness (`LEGACY_ROOT=legacy`), keep `public/`, `templates/`, `resources/views/` at root | lead | `legacy/**`, `legacy/harness/**`, `.gitignore` | harness `run.sh` + `capture.sh` still reproduce identical fixture hashes |
| P0.2 Scaffold Bun app: package.json/tsconfig/bunfig/env/config, Elysia boot, static mounts, error pages, dev script | foundation | `package.json`, `src/server.ts`, `src/app.ts`, `src/config.ts`, `src/static/**` | `bun run dev` serves `/public/css/app.css` with legacy headers |
| P0.3 View adapter (edge.js) + helpers + route-name registry; render all 46 templates | lead | `src/views/**` | conformance test renders all 46 templates; index/tournament/kategori posts render without error |
| P0.4 Realtime skeleton: `io.bind(engine)`, path routing, room join, one echo event | tanding-live | `src/realtime/**` | e2e socket test passes on the app server |
| P0.5 Export smoke: xlsx load+write, docx render, PDF print with cached Chromium | io | `src/exports/**`, `scripts/verify/export-smoke.ts` | 3 smoke scripts pass |
| P0.6 Verify harness: http/service/socket/db diff runners | verify | `scripts/verify/**` | runners execute and report expected "not implemented" failures |

### Phase 1 — Database & import
P1.1 Drizzle schema + migrations · P1.2 importer + cleanup + report · P1.3 seed command · P1.4 repo/query layer + payload composers.
Exit: DB parity green; 9 service fixtures deep-equal (except documented fixes).

### Phase 2 — Admin CRUD
P2.1 tournament · P2.2 kategori (tanding + seni) · P2.3 peserta (tanding/seni/official + bulk groups) · P2.4 uploads/logos + kontingen/jabatan.
Exit: `/tournament`, `/kategori`, `/kategori-seni/*`, `/peserta/**` HTML parity; POST → 302 + DB effects match legacy (mutation fixtures).

### Phase 3 — Draws & tanding scheduling
P3.1 undian (tanding/seni/lock/bagan) · P3.2 bracket generation from `TEMPLATE_BAGAN` · P3.3 jadwal tanding + gelanggang/partai updates + resets · P3.4 bracket-info · P3.5 rekap juara/medali + `getNilai` · P3.6 XLSX bracket export + 2 DOCX jadwal prints.
Exit: `/undian/**`, `/pertandingan/jadwal/tanding`, `/pertandingan/rekap-*` parity; deterministic bracket fixtures for n=2..19; export structural parity.

### Phase 4 — Tanding live scoring
P4.1 socket handlers + transactional scoring + broadcast fixes · P4.2 `tanding/*` pages + `mulai-pertandingan` + `pengumuman-*` · P4.3 PDF export.
Exit: 6 socket fixtures + concurrency test; 5 tanding pages parity; PDF export works.

### Phase 5 — Seni
P5.1 pool scheduling + jadwal seni + updates/resets · P5.2 seni scoring (tunggal/ganda/regu) + publish + DIS · P5.3 12 seni pages · P5.4 seni DOCX prints.
Exit: seni formula fixtures (456 / 216), 3 seni match payloads, seni pages parity.

### Phase 6 — Parity hardening & ops
Full-route sweep, Playwright visual regression, header/content-type parity, N+1 elimination, Dockerfile, README, security backlog doc, final layout cleanup.
Exit: complete verification suite green; `docker build && docker run` serves the app from a fresh DB import.

---

## 9. Agent topology

| Agent | Responsibility | Write scope |
|---|---|---|
| **lead** (root) | architecture, view adapter, route table, integration, code review, final parity | `src/views/**`, `src/routes.ts`, `src/app.ts`, docs |
| **foundation** | scaffold, static, config, CSRF/session, middleware | `package.json`, `src/server.ts`, `src/http/**`, `src/static/**`, `src/config.ts` |
| **data** | Drizzle schema/migrations/importer/repos/payload composers | `src/db/**`, `src/domain/payloads/**`, `drizzle/**` |
| **admin** | tournament/kategori/peserta/official services + handlers | `src/domain/{tournament,kategori,peserta,official}*` |
| **schedule** | undian, bracket, jadwal tanding, rekap, XLSX | `src/domain/{undian,bracket,jadwal-tanding,rekap}*`, `src/exports/xlsx.ts` |
| **tanding-live** | realtime layer, tanding scoring/lifecycle, PDF | `src/realtime/**`, `src/domain/tanding-live*`, `src/exports/pdf.ts` |
| **seni** | pool scheduling, seni scoring/publish, DOCX | `src/domain/{jadwal-seni,seni-live}*`, `src/exports/docx.ts` |
| **verify** | fixture runners, visual regression, DB/export parity | `scripts/verify/**`, `legacy/fixtures/` (read-only) |

Rules: each agent works only inside its scope; shared tasks carry the scope; interfaces (`src/db/repos.ts`, `src/views/index.ts`, `src/realtime/contract.ts`) are owned by lead/data and frozen before fan-out; the lead reviews every merge boundary and runs `scripts/verify.sh`.

---

## 10. Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| HTML parity drift from view adapter helpers (`route()`, `style()`, `url`) | medium | engine conformance test renders all 46 templates; byte-diff fixtures; helpers ported from audit 06 §2 with exact call sites |
| `@socket.io/bun-engine@0.1.2` is young | medium | spike passed; pin version; fallback B = raw WS + client modules rewrite (scoped in `docs/audit/05` §8) |
| Derived `data-pertandingan` payload mismatch | high if rushed | payload composers unit-tested + socket/service fixture gates; never serve stale blobs |
| Legacy JSON quirks (string/number `nilaiString`, `"1".."5"` keys, `-` pemenang) | medium | preserve exact shapes; golden fixtures are the arbiter |
| Export libraries under Bun | medium | P0.5 smoke; fallback to a Node 22 sidecar for PDF only (`node:child_process`), pinned Docker |
| PDF export needs Chromium | medium | cached Playwright Chromium + `CHROMIUM_PATH`; Dockerfile installs chromium; documented fallback |
| Seeded data inconsistencies (dangling FKs, `'{}'` seni init) | high | cleanup map + import report; explicit "uninitialised" handling |
| Time: 73 routes + 4 disciplines of domain logic | high | phase gates; parallel agents; parity tests prevent regression; scope frozen (no features) |
| Browser timezone/format differences in fixtures | low | normalise timestamps in diff; `TZ=Asia/Jakarta` in harness and tests |

---

## 11. Non-goals

* No changes to rendered markup, CSS, assets, labels, or page flows (the UI is frozen).
* No new features (auth/RBAC, multi-user roles, audit log, i18n, REST API versioning).
* No client-module rewrite in this project (kept as-is; the socket protocol is preserved).
* No redesign of the seni medal recap unless it can be added without touching existing pages (§6.6).
* No multi-process/clustering, no Postgres/MySQL, no ORM change beyond Drizzle.
* No reconstruction of the source-less bundles (`app.js`, `datatables.js`, `app.css`).

---

## 12. Definition of done

1. `bun run start` serves the entire legacy URL surface from a freshly imported DB. — **DONE**
2. HTTP/service/socket/visual parity suites are green (or every accepted deviation is listed and reviewed). — **DONE**: 19/19 fixtures, 44/44 live sweep, 10/10 service, 6/6 socket, 18/18 screenshots (0 pixel diff), 82/82 DB; deviations in `docs/DEVIATIONS.md`.
3. All 73 routes exercised; fixtures, service scenarios, socket scenarios, DB parity and export parity pass. — **DONE**
4. `bun test` covers bracket generation, scheduling, tanding/seni scoring, recaps, payload composers. — **DONE** (489 tests).
5. `docker build` produces a runnable image; README documents setup, import, verify, and the deviation list. — **DONE**: `docker build` + `scripts/docker-smoke.sh` 12/12; README, `docs/SECURITY.md`, `docs/OPERATIONS.md`, `docs/DEVIATIONS.md`, `docs/PERFORMANCE.md`.
6. Legacy app lives only under `legacy/` (oracle); the root app is Bun + TypeScript + SQLite only. — **DONE**

---

## Appendix — audit index

| Doc | Content |
|---|---|
| `docs/audit/01-http-routes.md` | 73 routes, middleware, CSRF, redirects, JSON shapes, 25 risks |
| `docs/audit/02-data-model.md` | 26 migrations, live schema, enums/DTOs, dirty data, new DDL |
| `docs/audit/03-tanding-engine.md` | brackets, scheduling, scoring, winner propagation, rekap, exports |
| `docs/audit/04-seni-engine.md` | units, pools, 5-juri formulas (456/216), publish, 35 bugs |
| `docs/audit/05-realtime.md` | 17+5 events, rooms, client DOM contract, concurrency |
| `docs/audit/06-ui-views.md` | 46 views, Edge feature set, admin JS contract, byte-level UI rules |
| `docs/audit/07-assets-io-ops.md` | 16.3 MiB assets, uploads, XLSX/DOCX/PDF, dependency map |
| `docs/audit/08-legacy-harness.md` | oracle boot, 61 fixtures, capture commands, service oracle |
