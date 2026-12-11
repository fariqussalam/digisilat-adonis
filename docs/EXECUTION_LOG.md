# Execution log — Bun rewrite

Append-only record of phase gates and evidence. Each entry: date, phase, what
landed, the exact gate command(s) and the result. Unverified claims do not go here.

## 2026-12-10 — P0.1 legacy move + oracle re-baseline

- `git mv` of the Adonis app into `legacy/`; `public/`, `resources/views/`,
  `templates/`, `exported/` stay at the repo root and are shared by symlinks
  (`legacy/public -> ../public`, etc.).
- Harness updated (`Dockerfile`, `entrypoint.sh`, `prepare-app.sh`, `capture*.{sh,js}`,
  `seed-db.sh`) to app root `/app/legacy` and `/work/legacy`.
- Gate: `legacy/harness/capture.sh --rebuild` → **every fixture hash
  identical** to the pre-move capture (only `meta.json` changed: git sha +
  `app_root: /app/legacy`). Native Node 14 oracle still boots.

## 2026-12-10 — P0.3 Edge view adapter

- `src/views/index.ts` renders the frozen templates with `edge.js@1.1.4` on Bun,
  factory `createRenderer({viewsRoot})`, legacy helpers
  `style/script/route/csrfField/range/lowerCase`, per-request locals
  (`csrfToken`, `url`, `activeTournament`) resolved above globals.
- Gate:
  - `GET /` rendered from the seed DB → **byte-identical** to
    `legacy/fixtures/http/index/body.html` (7,761 B, `tests/views/index-parity.test.ts`).
  - No-active-tournament page → byte-identical to a new oracle capture
    (`tests/views/fixtures/index-no-tournament.html`); confirmed against the live
    legacy app that the `Turnamen : undefined` badge quirk is real.
  - Helper markup conformance + all 46 templates render
    (`tests/views`, 53 tests, 0 fail).
  - `bun run typecheck` clean.

## 2026-12-10 — P0.2 HTTP core

- `src/app.ts` (Elysia: static-first, body parsing 20 MB, CSRF double-submit,
  same-origin guard for the 9 GET-side-effect routes, shield headers, 73 frozen
  routes, handler auto-discovery with 501 fallback), `src/server.ts`
  (single `Bun.serve`, `/socket.io/*` → realtime engine, `startServer()` used by
  tests), `src/http/*` (context/registry/body/csrf/cookies/guards/response/
  tournament), `src/static/*` (legacy URLs + `mime@1.4.1` types, ETag/304,
  traversal guards).
- Gate: `bun test tests/http` → 54 pass; `bun test` → 194 pass / 0 fail;
  `bun run typecheck` clean; `PORT=0 bun src/server.ts` boots; GET `/` 200,
  `/css/app.css` `text/css`, `/js/app.js` `application/javascript`, POST without
  CSRF 403, unknown handler 501.

## 2026-12-10 — P0.4 realtime transport

- `src/realtime/{index,contract,handlers}.ts`: socket.io 4.8.4 +
  `@socket.io/bun-engine` (protocol v5 / EIO=4, unchanged 4.1.2 client bundle),
  room `${type}-${pertandinganId}`, full 16-event C→S catalogue, `RealtimeServices`
  seam for P4/P5, `timer-command` verbatim relay, exact-room refresh.
- Gate: `bun test tests/realtime` → 19 pass (joins, upgrades, room separation,
  clamps, service delegation, null suppression).

## 2026-12-10 — P1 data layer

- 19-table STRICT schema + drizzle migration; importer preserves ids, drops the 9
  documented dirty rows, extracts 184 `tanding_penilaian` rows, normalises
  `alasan_kemenangan`; `foreign_key_check` empty; payload composers deep-equal
  the captured `tanding-13` and `seni-5` payloads (relations resolved from live
  tables, JSON blobs inert); `listKategori` + `getRekapJuara` match their
  fixtures.
- Gate: `bun run db:import` exit 0 + report; `bun run db:seed --force`;
  `bun test tests/db` → 48 pass. `service-parity` 6/9 (rest are P3-owned or
  fixture-normalisation work, tracked with the verify agent).

## 2026-12-10 — P0.5 exports

- `src/exports/{xlsx,docx,pdf,filenames}.ts`: template-driven XLSX/DOCX with the
  exact legacy filenames; PDF via cached Chromium with shared-lib fallback (legacy
  dewan page renders: 975,399 B, Letter landscape) — no skip.
- Gate: `bun test tests/exports` → 20 pass.

## 2026-12-10 — P0.6 verification harness

- `scripts/verify.sh` + `scripts/verify/*`: http/service/socket/db/screenshot
  parity runners with normalisation, reports, pixel diff.
- Gate: oracle self-test 19/19 http, 6/6 socket, 98/98 db, 18/18 screenshots with
  0 differing pixels (proves the harness before the new app is complete).

## Integration snapshot (after P0/P1)

- `bun test` 194 pass / 0 fail; `bun run typecheck` clean.
- New app boots from `data/digisilat.sqlite`; `GET /` byte-identical to the
  oracle; other routes still 501 until P2-P5.
- `http-parity` 1/19 (expected), `socket-parity` 3/6 (no services yet),
  `db-parity` 72/91 (documented cleanup deltas — verifier expected-cleanup mode
  in flight).

## In flight

P2 admin CRUD (task-6) · P3 draws/schedule (task-7) · P5 seni (task-9) ·
verifier follow-ups (summary bug, expected-cleanup mode, service normalisation,
full-sweep mode). P4 tanding-live is queued behind P3's match-list composer.

## 2026-12-10 — P2–P5 landed + full gate green

Suites (app on :3000, oracle on :13333, freshly seeded DB, `scripts/verify.sh --sweep`):

| suite | result |
|---|---|
| http-parity (19 fixtures) | **19/19 (100 %)** |
| http-parity-all (44-route live sweep vs oracle) | **44/44 (100 %)**, 11 documented skips |
| service-parity (10 captures) | **10/10 (100 %)** incl. known-error probe |
| db-parity (imported DB vs golden seed) | **82/82 (100 %)** + 11 expected-cleanup skips |
| socket-parity (6 scenarios) | **6/6 (100 %)** |
| screenshots (18 routes × 2 viewports, oracle vs new) | **18/18 (100 %)**, 0 differing pixels |

- `bun test` 478 pass / 0 fail; `bun run typecheck` clean.
- Notable parity facts: `/tournament`, `/kategori`, `/peserta/*`, `/undian/*` (incl.
  query variants), `/pertandingan/jadwal/{tanding,seni}`, `/pertandingan/rekap-juara`,
  `/tanding/gelanggang/1/{dewan,display,juri,timer}`, `/seni/pool/1`,
  `/pertandingan/bracket-info` (JSON-identical) all byte-identical to the oracle.
- Test-only fixes landed during integration: view `url` global is pathname-only,
  service adapter now calls the P3 `getPertandinganList`, db-parity runs before
  the mutating socket suite.

## 2026-12-10 — P6: performance, ops, Docker, docs

- Perf (task-11): statement-level optimisation with byte-identical output.
  Seeded DB: `/pertandingan/jadwal/tanding` 112 → 9 statements (10.5 → 4.1 ms p50),
  `/tanding/gelanggang/1` 38 → 10, `/pertandingan/rekap-juara` 66 → 20,
  `/peserta/tanding` 22 → 6. Synthetic 8-class tournament: jadwal 1619 → 9
  statements (109 → 10 ms p50), gelanggang 610 → 10, rekap-medali 492 → 13.
  Added `src/db/batch.ts`, batched rekap/repos, index migration
  `drizzle/0001_overjoyed_leader.sql` (checked with EXPLAIN QUERY PLAN), and
  `scripts/verify/perf.ts` as a permanent budget gate. `docs/PERFORMANCE.md`.
- Error behaviour: production mode leaks no stack traces; 404/500 shapes and
  server-side logging tested (`tests/parity/errors.test.ts`).
- Ops (task-10): `Dockerfile` (two-stage `oven/bun:1.4.5`, non-root, healthcheck,
  first-boot seed import, `data/` volume, opt-in Chromium), `.dockerignore`,
  `scripts/docker-smoke.sh`, `README.md`, `docs/SECURITY.md`, `docs/OPERATIONS.md`.
  Decision: the 126 KB golden seed ships in the image so `docker run` is
  self-contained; `legacy/` and tests never enter the image.
- Optional `APP_BASIC_AUTH` gate is now actually enforced (constant-time
  compare, 401 + `WWW-Authenticate`, off by default) — docs updated.
- `docs/DEVIATIONS.md` is the canonical deviation register.

## 2026-12-10 — FINAL GATE (Definition of Done)

Fresh seed + app on :3000 + legacy oracle on :13333:

| suite | result |
|---|---|
| http-parity (19 golden pages) | 19/19 (100 %) |
| http-parity-all (44-route live sweep) | 44/44 (100 %), 11 documented skips |
| service-parity (10 captures) | 10/10 (100 %) |
| db-parity (imported vs golden seed) | 82/82 (100 %) + 11 expected-cleanup skips |
| socket-parity (6 scenarios) | 6/6 (100 %) |
| screenshots (18 routes × 2 viewports) | 18/18 (100 %), 0 differing pixels |
| `bun test` | 489 pass / 0 fail (34 files) |
| `bun run typecheck` | clean |
| `docker build` + `scripts/docker-smoke.sh` | 12/12 (health, 8 routes, static, first-boot import, clean logs) |

Frozen trees `resources/views/`, `public/`, `templates/`, `exported/` are
byte-identical to `master` (`git diff master -- …` empty). The root app has no
runtime dependency on `legacy/` (proven by the Docker image, which excludes it).

## 2026-12-10 — Evolution Phase 1 increment (React pilot + `/api/v2`)

First increment of `docs/EVOLUTION_PLAN.md` Phase 1. Auth, the hardening pass
(H1–H5) and CI remain deferred by the 2026-12-10 decisions; nothing in the
legacy pipeline changed behaviour.

- `shared/` contract package (zod 4): API success/error envelopes and the
  tournament DTO, imported by both the Bun server and the React client.
- `src/api/`: additive `/api/v2` seam (router, error envelope, JSON 404/405/500)
  with `GET /api/v2/screens/tournaments`. Wired into `src/app.ts` after the
  optional Basic Auth gate; non-`/api/` paths fall through untouched.
- `web/`: React 19 + Vite + TypeScript + TanStack Router/Query pilot, served at
  `/app/*` by `src/web-serve.ts` (503 with a build hint when `web/dist` is
  missing). Legacy URLs are untouched.
- Handler hygiene: `src/http/handler-helpers.ts` (semantics-preserving, including
  the finite-vs-integer active-tournament split), five handlers refactored
  (29 insertions / 102 deletions), generated `RouteHandlerName` union
  (`bun run generate:handlers`) and a manifest→registry test (73 routes /
  68 handlers).
- `db:generate` now chains `src/db/strictify.ts`; STRICT test added.
- Verification: `bun test` **538 pass / 0 fail** (41 files), `bun run typecheck`
  clean, `bun run web:build` green (421.95 kB JS / 132.25 kB gzip). Smoke on
  :3999 with the seeded DB: `/api/v2/screens/tournaments` 200 JSON, unknown
  `/api/*` 404 JSON, `/app/` 200 HTML, `/app/assets/*.js` 200, legacy `/` 200.

Deferred and tracked: auth, H1–H5, CI/lint, `noUncheckedIndexedAccess`.

## 2026-12-10 — Evolution Phase 2 increment (first page cutover: `/tournament`)

First real page moved to React behind a per-area kill switch. Legacy remains the
default; nothing changes unless `REACT_PAGES=tournament` is set.

- Route ownership: `src/http/react-manifest.ts` (`REACT_PAGES`, exact legacy
  paths, unknown keys ignored) + `serveWebApp(request, { pages })`; `/app/*`
  behaviour unchanged.
- CSRF bootstrap: `GET /api/v2/csrf` returns the legacy double-submit secret and
  sets the signed `csrf-secret` cookie (`cache-control: no-store`); React forms
  POST to the existing legacy mutations with hidden `id` + `_csrf`.
- React: ported the legacy admin layout (`web/src/layout/AdminLayout.tsx`:
  sidebar/topbar/content/footer, feather icons, Peserta collapse, conditional
  Jadwal/Rekap links, active tournament badge) and the tournament list page
  (`#datatables-turnamen`, activate/delete POST forms, edit links, Font Awesome
  action icons). Router now serves `/tournament`; `/` and `/app` redirect.
- Shared DTO: `jadwal_generated` / `jadwal_seni_generated` added (sidebar
  conditionals), API projection and contract tests updated.
- Verification: `bun test` **567 pass / 0 fail** (43 files), typecheck clean,
  `bun run web:build` green (516.58 kB JS / 156.10 kB gzip). Smoke on a temp
  imported DB with `REACT_PAGES=tournament`: `/tournament` serves the shell while
  `/tournament/create`, `/kategori`, `/` stay legacy; `GET /api/v2/csrf` sets the
  cookie; `POST /tournament/activate` with token → 302 and the active row changes;
  a bad token → 403; without the flag `/tournament` is the legacy page.
- Deferred in this page: DataTables search/sort/paging, `vex` confirmation
  styling (native `confirm`), create/edit pages (still legacy full-page
  navigation), sidebar "Buat Jadwal" CTAs.

## 2026-12-11 — Full React cutover, legacy renderer deleted, v1.0.0

The per-area `REACT_PAGES` cutover was completed early and the legacy frontend was
removed instead of retained. Details and deviations:
`docs/REACT_FULL_MIGRATION.md`.

- **Pages:** 34/34 (23 admin + 11 live) are React screens at the legacy URLs.
  Read API `/api/v2/screens/*` with dynamic `:param` matching; writes keep the
  legacy POST routes + CSRF (`web/src/lib/mutations.ts`).
- **Removed:** `edge.js`, 46 `.edge` templates, `src/views/`, page GET handlers,
  `view:*` dispatch, and 110 client files (5.15 MB) — `public/` now has **zero**
  `.js` files. CSS/fonts/images and `templates/` kept.
- **Client:** React 19 + Vite 7 SPA, TanStack Router/Query,
  `react-data-table-component` replacing DataTables, bundled `socket.io-client`
  4.8.4 replacing the frozen 4.1.2 bundle, React bracket instead of
  `jquery.bracket`, React timers instead of `easytimer`.
- **Server surface:** 73 manifest routes stay in `src/routes/manifest.ts`; 46 are
  still mounted (29 POST + 17 server-only GETs: downloads, prints, PDF,
  bracket-info, lock/generate/reset, announcements). React-owned GETs serve the
  SPA shell.
- **Deliberate gaps:** `/pertandingan/rekap-medali-seni` stays the documented
  501 (the legacy view never existed); prints/PDF stay server-rendered; the 9
  state-changing GETs remain GET links (draw lock is still `<a href>`).
- **Verification:** `bun test` **511 pass / 0 fail** (41 files, 5 188 assertions),
  `bun run typecheck` clean, `bun run web:build` green (~1 MB JS),
  `docker build` + boot + route/API/static smoke green; headless-Chrome
  screenshots of admin and live screens show the legacy UI preserved.
- **Release:** branch `rewrite` pushed (`origin/rewrite`), tag **`v1.0.0`**.
  Docs synced: this log, `EVOLUTION_PLAN.md` status, `DEVIATIONS.md`
  (post-React contract), `SECURITY.md` (Basic Auth status).

Still open after this cutover: auth, H1–H5 hardening, CI/lint, realtime v2,
draw engine v2, query layer v2, retiring `legacy/`.

## 2026-12-11 — Realtime v2 delivered (`/live`, tokens, timer, chaos suite)

Realtime v2 shipped on branch `rewrite` beside the untouched v1 handlers.
Protocol/design reference: `docs/REALTIME_V2.md`; contract `shared/live-v2.ts`;
state machine `shared/match-state.ts`.

- **Persistence:** `version` columns on `pertandingan` / `pertandingan_seni` plus
  a STRICT `match_timer` table (`drizzle/0002_legal_rocket_racer.sql`,
  `src/db/live-repos.ts`). `startServer()` now applies Drizzle migrations at boot
  (`openDb(); runMigrations(db())`) before serving, so a bare `bun src/server.ts`
  run and the container can never use a DB missing the v2 schema.
- **Server:** `/live` namespace (`src/realtime/v2/`) — HMAC token handshake,
  typed mutations with acks, atomic version bump (`UPDATE … RETURNING`) on every
  mutation path, `state`/`timer:state`/`presence`/`server:shutdown`, 10-minute
  in-memory dedupe, 20 mutations/s burst-40 per socket, `shared/match-state.ts`
  transitions. Tanding `match:start` runs the legacy venue reset (peers bumped +
  rebroadcast); tanding `match:finish` deliberately keeps the match `BERJALAN`
  (deviation V4), seni publish sets `SELESAI` (V1). Legacy HTTP start/announce
  handlers now call the best-effort out-of-band `broadcastMatchState()`.
- **Token endpoint:** `GET /api/v2/live/token?type&matchId&role&judgeNo` →
  `{ "data": { token, expiresAt, claims } }`; `base64url(claims).HMAC-SHA256(
  APP_KEY)`, 8 h, role + match + judge binding, `timingSafeEqual`; protocol
  errors `INVALID_PAYLOAD` (400) / `UNKNOWN_MATCH` (404). The client unwraps the
  `{ data }` envelope (the token-response envelope bug is fixed).
- **Client:** `web/src/lib/live/v2/` token cache (5-minute refresh margin),
  socket, outbox (4 s ack timeout, 250 ms → 2 s backoff, max 8 attempts, protocol
  errors never retried, reconnect replay), version-gap reducer with server-timer
  re-anchor, and the `useLiveMatch` hook.
- **Adoption:** all five tanding screens (`admin`/`dewan`/`juri`/`timer`/
  `display`) and every seni discipline + admin screen (through
  `web/src/screens/live/seni/hooks.ts`) run on v2; no live screen imports a v1
  hook or `socket.io-client` directly. The legacy adapter stays available but is
  unused.
- **H19 fixed:** root devDependency `socket.io-client` 4.1.3 → 4.8.4, matching
  the web workspace and the server.
- **Verification (re-run for this entry):** `bun test` **631 pass / 0 fail**
  (49 files, 5 699 assertions, 47.6 s); `bun test
  tests/realtime/v2-chaos.test.ts` **11 pass / 0 fail** (deterministic 3×) —
  exactly-once after a lost ack, duplicate concurrent delivery, version-gap
  recovery, timer authority/drift, 10 sockets × 10 scores, the real client outbox
  against the server, role/token boundaries, and a 1000-event load smoke (10
  sockets × 100; ack p95 89 ms on that run — correctness-only assertions). The
  typecheck/`web:build` gates and the Docker build + boot smoke were green at
  hand-off and were not re-run for this docs-only update.
- **Remains:** delete v1 handlers/rooms/`socket.io.min.js` (Phase 7); durable
  idempotency (dedupe is in-memory and lost on restart); real auth/RBAC (v2
  tokens are capabilities and `/live` + `/socket.io/*` still bypass
  `APP_BASIC_AUTH` — H3); peer fan-out for the legacy HTTP `mulai-pertandingan`
  venue reset; multi-instance Socket.IO adapter if the deployment ever scales.

Docs synced: `REALTIME_V2.md`, `EVOLUTION_PLAN.md` (§5, Phase 3, H15/H19),
`README.md`, `SECURITY.md`, `OPERATIONS.md`.
