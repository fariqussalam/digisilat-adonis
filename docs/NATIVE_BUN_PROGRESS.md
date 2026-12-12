> Historical record of the previous attempt. Start with docs/NATIVE_BUN_PLAN.md. The resume instructions and completion claims below are superseded.

# Native Bun and TypeScript migration — progress log

Resume here. This file is the running record required by
`docs/NATIVE_BUN_PLAN.md`; it is updated at every phase boundary. Read
`AGENTS.md`, `docs/NATIVE_BUN_PLAN.md` and the current code before trusting any
older narrative.

## Status

| Field | Value |
|---|---|
| Started | 2026-12-12 (Asia/Jakarta) |
| Current phase | **Phase 5 — next** (Phase 0–4 complete) |
| Baseline revision | `e450f30f52dc9ed76438ef8124d24087d18da98b` |
| Working tree at start | clean except untracked `AGENTS.md` and `docs/NATIVE_BUN_PLAN.md` |
| Runtime | Bun 1.4.5, Node 26.14.0 (only for tooling), TypeScript 5.9.3 |
| Framework pins | Elysia 1.4.32, Drizzle 0.45.4, zod 4.6.7, React 19.3, Vite 7.3 |
| Next task | Phase 5 recaps, print and exports: juara/medali, DOCX/PDF/XLSX download paths |

### How to resume

1. `bun install` (root) and `bun run web:install`, then `bun run db:import` into a
   **disposable** `DB_PATH` (never mutate `data/digisilat.sqlite`).
2. `bun run typecheck && bun test && bun run web:build` — compare with the
   baseline below; the only expected failures are the 20 documented ones.
3. Read the phase sections at the end of this file for the last unfinished task.

## Phase 0 — baseline evidence (2026-12-12)

All commands run from the repository root with `APP_KEY` set by
`tests/setup.ts` (tests) or an explicit throwaway key (manual boot).

| Check | Command | Result |
|---|---|---|
| Typecheck | `bun run typecheck` | pass (exit 0) |
| Tests | `bun test` | **611 pass / 20 fail / 631 total, 49 files** |
| Web build | `bun run web:build` | pass; `dist/assets/index-*.js` 1,025.83 kB (gzip 279.27 kB) |
| Isolated DB | `bun src/db/import.ts --from seed/digisilat.seed.sqlite --out /tmp/… --report /tmp/…` | 338 rows / 19 tables, 184 tanding + 0 seni scores, FK check empty |
| Boot smoke | `startServer({port:0})` with copied DB | `/api/v2/screens/tournaments` 200 JSON, `/api/v2/csrf` 200 JSON, `/api/unknown` 404 JSON, `/tournament` 200 SPA HTML, `/css/app.css` 200 `text/css` |

### Pre-existing test failures (do not weaken assertions)

The capture fixtures under `legacy/fixtures/` are **not committed** (only
`.capture.json` exists), so the parity suites that read them fail before any
migration change. The two realtime-token failures are time/base64 test
brittleness, not app regressions:

- **18 fixture-dependent**: `tests/db/payloads`, `tests/db/import` (meta.json),
  `tests/db/repos` (service fixtures), `tests/domain/*` categories/recap,
  `tests/parity/errors` service-parity adapter, `tests/domain/tanding-live/socket-fixtures`.
- **2 clock/encoding brittle**: `tests/realtime/v2-token.test.ts`
  "mints claims with the 8 h TTL" (hard-coded `fixedNow` 2026-12-11 is already
  older than the real clock, so verification sees it expired) and "rejects a
  tampered signature" (base64url last-character change can decode to the same
  HMAC bytes).

Recorded here rather than fixed silently; Phase 1 must keep the same count.
`bun test` returns non-zero today, so gates are compared per-file/name.

## Phase 0 — workflow inventory

Derived from `src/routes/manifest.ts` (73 routes), `src/http/guards.ts`,
`src/http/react-manifest.ts`, the handler registry and a grep of React callers.
`Kind` is the observable behaviour today. `Phase` is the migration slice that
owns the replacement. "SPA already" means the page URL is served by the React
shell and its data comes from a read-only `/api/v2/screens/*` endpoint; the
legacy server handler for that page is dead.

| Verb | URL | Kind | Current caller | Replacement | Phase |
|---|---|---|---|---|---|
| GET | `/` | page | React SPA page (TanStack route) | SPA page, no API needed | — |
| GET | `/file/download` | print/download | manifests / scripts | keep direct handler (download) | Phase 5 |
| GET | `/tournament` | page | React SPA page (TanStack route) | /api/tournaments (POST/PATCH/DELETE) | Phase 2 |
| GET | `/tournament/create` | page | React SPA page (TanStack route) | /api/tournaments (POST/PATCH/DELETE) | Phase 2 |
| POST | `/tournament/save` | mutation | TournamentList / TournamentCreate / TournamentEdit | /api/tournaments (POST/PATCH/DELETE) | Phase 2 |
| GET | `/tournament/edit/:id` | page | React SPA page (TanStack route) | /api/tournaments (POST/PATCH/DELETE) | Phase 2 |
| POST | `/tournament/update` | mutation | TournamentList / TournamentCreate / TournamentEdit | /api/tournaments (POST/PATCH/DELETE) | Phase 2 |
| POST | `/tournament/delete` | mutation | TournamentList / TournamentCreate / TournamentEdit | /api/tournaments (POST/PATCH/DELETE) | Phase 2 |
| POST | `/tournament/activate` | mutation | TournamentList / TournamentCreate / TournamentEdit | /api/tournaments (POST/PATCH/DELETE) | Phase 2 |
| GET | `/tournament/seed/:id` | state-changing GET | TournamentList / TournamentCreate / TournamentEdit | /api/tournaments (POST/PATCH/DELETE) | Phase 2 |
| GET | `/tournament/delete-data` | state-changing GET | TournamentList / TournamentCreate / TournamentEdit | /api/tournaments (POST/PATCH/DELETE) | Phase 2 |
| GET | `/kategori` | page | React SPA page (TanStack route) | /api/categories (POST/PATCH/DELETE) | Phase 3 |
| POST | `/kategori/save` | mutation | KategoriList / KategoriSeniCreate / KategoriSeniEdit | /api/categories (POST/PATCH/DELETE) | Phase 3 |
| POST | `/kategori/update` | mutation | KategoriList / KategoriSeniCreate / KategoriSeniEdit | /api/categories (POST/PATCH/DELETE) | Phase 3 |
| POST | `/kategori/delete` | mutation | KategoriList / KategoriSeniCreate / KategoriSeniEdit | /api/categories (POST/PATCH/DELETE) | Phase 3 |
| GET | `/kategori-seni/create` | page | React SPA page (TanStack route) | /api/categories (POST/PATCH/DELETE) | Phase 3 |
| POST | `/kategori-seni/save` | mutation | KategoriList / KategoriSeniCreate / KategoriSeniEdit | /api/categories (POST/PATCH/DELETE) | Phase 3 |
| GET | `/kategori-seni/edit/:id` | page | React SPA page (TanStack route) | /api/categories (POST/PATCH/DELETE) | Phase 3 |
| POST | `/kategori-seni/update` | mutation | KategoriList / KategoriSeniCreate / KategoriSeniEdit | /api/categories (POST/PATCH/DELETE) | Phase 3 |
| GET | `/kategori-seni/delete/:id` | state-changing GET | KategoriList / KategoriSeniCreate / KategoriSeniEdit | /api/categories (POST/PATCH/DELETE) | Phase 3 |
| GET | `/kategori-seni/manual-update` | read | KategoriList / KategoriSeniCreate / KategoriSeniEdit | /api/categories (POST/PATCH/DELETE) | Phase 3 |
| GET | `/peserta/tanding` | page | React SPA page (TanStack route) | /api/participants (POST/PATCH/DELETE) | Phase 3 |
| GET | `/peserta/seni` | page | React SPA page (TanStack route) | /api/participants (POST/PATCH/DELETE) | Phase 3 |
| GET | `/peserta/official` | page | React SPA page (TanStack route) | /api/participants (POST/PATCH/DELETE) | Phase 3 |
| GET | `/peserta/create/:type` | page | React SPA page (TanStack route) | /api/participants (POST/PATCH/DELETE) | Phase 3 |
| GET | `/peserta/edit/:type/:id` | page | React SPA page (TanStack route) | /api/participants (POST/PATCH/DELETE) | Phase 3 |
| POST | `/peserta/save/:type` | mutation | PesertaForm / PesertaGroupForm / usePesertaDelete | /api/participants (POST/PATCH/DELETE) | Phase 3 |
| POST | `/peserta/update/:type` | mutation | PesertaForm / PesertaGroupForm / usePesertaDelete | /api/participants (POST/PATCH/DELETE) | Phase 3 |
| POST | `/peserta/delete/:type` | mutation | PesertaForm / PesertaGroupForm / usePesertaDelete | /api/participants (POST/PATCH/DELETE) | Phase 3 |
| GET | `/peserta/create-group/:type` | page | React SPA page (TanStack route) | /api/participants (POST/PATCH/DELETE) | Phase 3 |
| POST | `/peserta/save-group/:type` | mutation | PesertaForm / PesertaGroupForm / usePesertaDelete | /api/participants (POST/PATCH/DELETE) | Phase 3 |
| GET | `/peserta/create-group-seni` | page | React SPA page (TanStack route) | /api/participants (POST/PATCH/DELETE) | Phase 3 |
| POST | `/peserta/save-group-seni` | mutation | PesertaForm / PesertaGroupForm / usePesertaDelete | /api/participants (POST/PATCH/DELETE) | Phase 3 |
| GET | `/undian/tanding` | page | React SPA page (TanStack route) | /api/draws (POST) | Phase 4 |
| GET | `/undian/seni` | page | React SPA page (TanStack route) | /api/draws (POST) | Phase 4 |
| GET | `/undian/bagan` | page | React SPA page (TanStack route) | /api/draws (POST) | Phase 4 |
| POST | `/undian/undi` | mutation | UndianTanding / UndianSeni | /api/draws (POST) | Phase 4 |
| POST | `/undian/export` | mutation | UndianTanding / UndianSeni | /api/draws (POST) | Phase 4 |
| GET | `/undian/lock` | state-changing GET | UndianTanding / UndianSeni | /api/draws (POST) | Phase 4 |
| GET | `/pertandingan/generate-jadwal` | state-changing GET | JadwalTanding / JadwalSeni / controls | /api/schedules (POST/PATCH) | Phase 4 |
| GET | `/pertandingan/jadwal/tanding` | page | React SPA page (TanStack route) | /api/schedules (POST/PATCH) | Phase 4 |
| POST | `/pertandingan/jadwal/update-gelanggang` | mutation | JadwalTanding / JadwalSeni / controls | /api/schedules (POST/PATCH) | Phase 4 |
| POST | `/pertandingan/jadwal/update-partai` | mutation | JadwalTanding / JadwalSeni / controls | /api/schedules (POST/PATCH) | Phase 4 |
| GET | `/pertandingan/bracket-info` | JSON read | manifests / scripts | /api/recaps (GET) | Phase 5 |
| POST | `/pertandingan/bracket-info` | mutation | manifests / scripts | /api/recaps (GET) | Phase 5 |
| GET | `/pertandingan/rekap-juara` | page | React SPA page (TanStack route) | /api/recaps (GET) | Phase 5 |
| POST | `/pertandingan/rekap-juara` | mutation | RekapJuara / RekapMedali / print forms | /api/recaps (GET) | Phase 5 |
| GET | `/pertandingan/rekap-medali` | page | React SPA page (TanStack route) | /api/recaps (GET) | Phase 5 |
| POST | `/pertandingan/rekap-medali` | mutation | RekapJuara / RekapMedali / print forms | /api/recaps (GET) | Phase 5 |
| GET | `/pertandingan/jadwal/reset-gelanggang` | state-changing GET | JadwalTanding / JadwalSeni / controls | /api/schedules (POST/PATCH) | Phase 4 |
| GET | `/pertandingan/rekap-medali-seni` | page | React SPA page (TanStack route) | /api/recaps (GET) | Phase 5 |
| POST | `/pertandingan/rekap-medali-seni` | mutation | RekapJuara / RekapMedali / print forms | /api/recaps (GET) | Phase 5 |
| GET | `/pertandingan/get-nilai` | JSON read | manifests / scripts | /api/recaps (GET) | Phase 5 |
| GET | `/pertandingan/generate-jadwal-seni` | state-changing GET | JadwalTanding / JadwalSeni / controls | /api/schedules (POST/PATCH) | Phase 4 |
| GET | `/pertandingan/jadwal/seni` | page | React SPA page (TanStack route) | /api/schedules (POST/PATCH) | Phase 4 |
| POST | `/pertandingan/jadwal/update-pool` | mutation | JadwalTanding / JadwalSeni / controls | /api/schedules (POST/PATCH) | Phase 4 |
| POST | `/pertandingan/jadwal/update-partai-seni` | mutation | JadwalTanding / JadwalSeni / controls | /api/schedules (POST/PATCH) | Phase 4 |
| GET | `/pertandingan/jadwal/reset-pool` | state-changing GET | JadwalTanding / JadwalSeni / controls | /api/schedules (POST/PATCH) | Phase 4 |
| GET | `/pertandingan/jadwal/reset-penampil` | state-changing GET | JadwalTanding / JadwalSeni / controls | /api/schedules (POST/PATCH) | Phase 4 |
| GET | `/pertandingan/cetak-jadwal/pool/:nomor_pool` | print/download | manifests / scripts | /api/recaps (GET) | Phase 5 |
| GET | `/pertandingan/lihat-jadwal/pool/:nomor_pool` | page | React SPA page (TanStack route) | keep direct handler (download) | Phase 5 |
| GET | `/pertandingan/cetak-jadwal/all-pool` | print/download | manifests / scripts | /api/recaps (GET) | Phase 5 |
| GET | `/pertandingan/cetak-jadwal-tanding/all` | print/download | manifests / scripts | /api/recaps (GET) | Phase 5 |
| GET | `/pertandingan/cetak-jadwal-gelanggang` | print/download | manifests / scripts | /api/recaps (GET) | Phase 5 |
| POST | `/pertandingan/jadwal/mulai-pertandingan` | mutation | JadwalTanding / JadwalSeni / controls | /api/schedules (POST/PATCH) | Phase 4 |
| GET | `/tanding/gelanggang/:nomor_gelanggang` | page | React SPA page (TanStack route) | /api/live (POST) | Phase 6 |
| GET | `/tanding/gelanggang/:nomor_gelanggang/:halaman` | page | React SPA page (TanStack route) | /api/live (POST) | Phase 6 |
| POST | `/tanding/pengumuman-pemenang` | mutation | live/tanding hooks | /api/live (POST) | Phase 6 |
| POST | `/tanding/pengumuman-pemenang-baru` | mutation | live/tanding hooks | /api/live (POST) | Phase 6 |
| POST | `/pertandingan/export-pdf` | mutation | manifests / scripts | /api/live (POST) | Phase 6 |
| POST | `/seni/jadwal/mulai-pertandingan` | mutation | live/seni hooks | /api/live (POST) | Phase 6 |
| GET | `/seni/pool/:nomor_pool` | page | React SPA page (TanStack route) | /api/live (POST) | Phase 6 |
| GET | `/seni/pool/:nomor_pool/:halaman` | page | React SPA page (TanStack route) | /api/live (POST) | Phase 6 |

### Non-route workflows still in scope

| Workflow | Today | Data effect | Disposition |
|---|---|---|---|
| `/socket.io` (EIO=4) | `src/server.ts` hands `/socket.io/*` to `createRealtime()`; `/live` v2 namespace with capability tokens | Scores, timers, match state | Phase 6: verify against `docs/REALTIME_V2.md`, keep transport, no HTTP change |
| `/api/v2/*` reads | Custom `handleApi()` matcher in `src/api/index.ts` (early interception in `handle()`) | Read only | Phase 1/2: re-home under Elysia typed routes; retire matcher with Phase 7 |
| `/api/v2/csrf` | Reuses session cookie + double-submit token | Sets signed cookie | Phase 1: keep; becomes the plugin's CSRF bootstrap |
| React SPA pages | `serveWebApp()` serves `web/dist` for React-owned patterns | None | Keep; screens migrate their writes per phase |
| Print views (`/pertandingan/cetak-*`) | Server handlers return HTML | Read only | Phase 5: keep direct responses, verify auth/filename/layout |
| Exports (`/undian/export`, `/pertandingan/export-pdf`, `/file/download`) | Server handlers stream files / JSON filename | Writes a file into `exported/` | Phase 5: keep direct responses, verify filenames/content |
| Uploads (logo) | `multipart/form-data` via `POST /tournament/update` | Writes `public/uploads` | Phase 2: explicit keep/replace/remove via Elysia multipart |
| State-changing GETs (9) | Same-origin guard only | Writes | Phase 2/4/6: convert to explicit `POST` commands, keep old GET adapter with same-origin guard until callers move |

### Active-tournament dependencies

`getActiveTournament()` is resolved once per legacy dispatch and injected as
`ctx.activeTournament`; the tournament API must resolve it per request from the
same source. Pages/routes that require an active tournament redirect to
`/tournament` when it is absent (setup must work with none). Every write in the
migration must resolve the active tournament server-side; the client must never
supply it implicitly.

## Phase 0 — decisions carried into the migration

1. **One Bun listener stays.** `Bun.serve` → `/socket.io/*` to realtime, all
   else to `handle()`. Add the JSON API inside Elysia rather than a second
   `Bun.serve`; transport rewrite is out of scope.
2. **Elysia becomes the single JSON API router.** The current `handleApi()` is a
   hand-written matcher (`matchApiPath`). Phase 1 introduces
   `src/modules/*` Elysia plugins mounted at `/api`; screens move per feature
   and the custom matcher is deleted when its last path is re-homed (Phase 7).
   During cutover both paths call the *same* domain function (no dual write).
3. **Reuse the domain layer.** `src/domain/*` already encodes the legacy rules
   and transactions; API handlers are thin adapters. No repository layer, no
   second ORM, no global client state.
4. **Keep the `{data}` / `{error:{code,message}}` envelope** and the shared zod
   contracts, extended with `FORBIDDEN`, `CONFLICT`, `VALIDATION` codes and an
   optional `fields` object. Additive, so `/api/v2` clients keep working.
5. **One client path.** `web/src/api.ts` keeps zod-validated fetch. Eden Treaty
   is evaluated in Phase 1 (spike + evidence); if it couples the browser build
   to server code or loses runtime validation, the typed fetch client stays.
6. **No schema change unless a rule requires it.** Existing STRICT schema,
   cascades, partial unique active index and WAL/FK pragmas remain.
7. **Preserve Indonesian UI and URLs.** New JavaScript only replaces the
   submission mechanism; markup, copy, redirect targets and filenames stay.

Rollback for each API cutover: the Elysia plugin is mounted from one line in
`src/app.ts`. Removing that line restores the legacy route table untouched,
because every new handler calls the existing domain function.

## Phase log

### Phase 0 — complete (2026-12-12)

- Baseline captured (above), inventory classified, uncertainties named:
  - `POST /pertandingan/rekap-*` are redirect-only today (verified in
    `src/http/handlers/jadwal-tanding.ts`) — replacement is a client-side
    navigation, no mutation endpoint needed.
  - `GET /kategori-seni/manual-update` is a read-only compatibility handler
    (no UI caller found); candidate for retirement in Phase 7.
  - Login/authorization is intentionally absent (product decision); the only
    gate is optional Basic Auth, applied before the API in `handle()`.
- Exit criteria met: every mounted route has a kind, caller and owning phase; a
  second developer can reproduce the baseline with the commands above.

### Phase 1 — complete (2026-12-12)

**Goal:** prove one request uses Elysia directly while the existing screens and
`/live` keep working.

Landed files:

| File | Purpose |
|---|---|
| `shared/http.ts` | codes `VALIDATION`/`FORBIDDEN`/`CONFLICT`, optional `fields` in the error body (strict schema) |
| `shared/tournament.ts` | `tournamentDetailSchema`, `tournamentWriteSchema`, create/update bodies, detail/command envelopes, canonical `/api/tournaments` paths |
| `src/api/errors.ts` | status map + `ApiError.fields` |
| `src/modules/http.ts` | shared-origin/CSRF guard, validation→`fields`, 405 `Allow` diagnostics |
| `src/modules/tournaments/{routes,service}.ts` | typed Elysia plugin + row→DTO projection/normalisation |
| `src/modules/api.ts` | single `/api` Elysia composition, error envelope, JSON 404/405, legacy `/api/v2` catch-all |
| `src/app.ts` | `handle()` calls `handleApiRequest()` instead of the bare matcher |
| `tests/modules/*` | 21 route tests, 5 real-entry-point tests, compile-time contract checks |

Endpoints: `GET /api/tournaments`, `GET /api/tournaments/:id`,
`POST /api/tournaments`, `PATCH /api/tournaments/:id`,
`DELETE /api/tournaments/:id`, `POST /api/tournaments/:id/{activate,seed,clear-data}`.
Every handler calls the existing `src/domain/tournament.ts` function; no rule or
transaction was re-implemented.

Decisions and why:

- **One API router.** `createApiModule()` composes the typed plugins and mounts
  the old matcher as `ALL /v2/*`. Deleting that one catch-all later removes the
  old dispatch; until then unknown `/api/v2` paths still answer JSON.
- **Hooks before routes.** Elysia snapshots hooks at route registration, so
  `onError` is declared before `.use(...)`. The route table is captured after
  composition for 405 `Allow` diagnostics only (dispatch stays Elysia's).
- **Guards on the plugin, not the app.** `onBeforeHandle` runs the same-origin
  check and CSRF double-submit for POST/PATCH/DELETE. GET/HEAD stay token-free
  like legacy shield. Basic Auth still runs earlier in `handle()`.
- **New codes are additive.** `/api/v2` clients keep the old four codes; new
  routes can distinguish 422/403/409. `fields` is optional and stripped out of
  the body when absent.
- **No active-tournament resolution in this slice.** Tournament CRUD is
  global; Phase 3+ resolves the active tournament per request on the server.

Evidence:

| Check | Result |
|---|---|
| `bun run typecheck` | pass (includes `tests/modules/type-contracts.ts` with `@ts-expect-error` for missing `nama`, unknown fields, boolean `is_active`, partial detail) |
| `bun test tests/modules` | 26 pass / 0 fail (21 route + 5 real-entry-point) |
| `bun test tests/api tests/http tests/modules` | 165 → 191 pass / 0 fail |
| `bun test` (full) | **638 pass / 19 fail / 657** — same fixture failures as baseline, minus one flaky token test; no new failure |
| `bun run web:build` | pass |
| Real entry point | `src/server.ts` spawned on a disposable imported seed: `/api/tournaments` 200, `/api/v2/screens/tournaments` 200, `/tournament` 200 HTML, `/css/app.css` 200, POST without token 403, POST with token 201, unknown 404 JSON, wrong method 405 + `Allow` |
| Manual curl-equivalent smoke | missing row → `404 {error:{code:NOT_FOUND}}`; bad id → `422 {fields:{id:[…]}}`; cross-origin + CSRF → 403 |

Eden Treaty evaluation (Phase 1 step 4) — **not adopted**, with evidence:

- Installed `@elysiajs/eden@1.4.9` in `web/`. A type-only `treaty<typeof apiModule>`
  import pulled the whole server graph into the web typecheck. `web/node_modules`
  resolved its own `elysia` copy, so `typeof apiModule` failed the
  `Elysia<any,…>` constraint on incompatible private `dependencies`/`adapter`
  declarations.
- Eden's inferred body for `tournamentWriteSchema` turned optional
  `tempat`/`waktu` into **required** `string | null`, so a valid
  `{ nama, tempat }` call did not compile — the type lost the schema's optionality.
- Web `noUnusedLocals` then flagged server-only imports, confirming the coupling.
- Reverted the install and spike; `web/src/api.ts` stays the single typed fetch
  client with runtime zod validation (the plan's documented fallback). This also
  keeps one client path for every screen during the migration.

Incident and correction (recorded because it touched operator data):

- The first version of the route tests passed `database: () => imported.db`
  (a property that does not exist). The accessor returned `undefined`, the domain
  default parameter silently fell back to `data/digisilat.sqlite`, and the
  mutation tests changed that runtime DB (deleted tournament 5, added rows).
- Detected immediately by `git status`/row inspection. Restored the canonical
  state with `bun run db:seed --force`; verified 3 tournaments, tournament 5
  active, 10 `pertandingan` for 5, `PRAGMA integrity_check = ok`.
- Fix: `createTournamentsModule` now rejects an accessor that returns no handle
  instead of falling back, and tests use `imported.handle.db`. No operator data
  remains altered.

Unverified / deferred to later phases:

- Body-size limit is still enforced only by `Bun.serve`'s 20 MB
  `maxRequestBodySize`; no API-specific JSON cap test yet (Phase 2 upload tests
  will cover multipart limits).
- Basic Auth on the API path is covered by the existing gate but no new test.
- Conflict mapping (`409`) exists but no current tournament operation can
  conflict; it is exercised in Phase 4 (draws/schedules).

Rollback: delete the `handleApiRequest` call in `src/app.ts#handle()` (restores
the old matcher path), or remove `.use(createTournamentsModule(options))` from
`src/modules/api.ts` (removes only the new routes). Domain data is untouched by
rollback.

### Phase 2 — complete (2026-12-12)

**Goal:** an operator manages tournaments end-to-end without legacy form
submission or full-page reloads.

Landed files:

| File | Purpose |
|---|---|
| `src/modules/tournaments/{routes,service,update-body,uploads}.ts` | resource routes, DTO projection, multipart intent parsing, logo storage |
| `shared/tournament.ts` | detail/write schemas, canonical paths, envelopes |
| `web/src/features/tournaments/{queries,mutations,TournamentFields}.tsx` | key factory, Query mutations, shared form fields |
| `web/src/lib/{csrf,api-client}.ts` | one CSRF cache and the typed JSON/multipart write client |
| `web/src/screens/tournament/*` | list/create/edit now call `/api/tournaments` |
| `tests/modules/*` | route tests, multipart tests, real entry point, two browser flows |

Final endpoints (all call `src/domain/tournament.ts`):

| Verb + path | Result |
|---|---|
| `GET /api/tournaments` | `{data:{tournaments:[…]}}`, ascending id |
| `GET /api/tournaments/:id` | detail incl. logos/scheduling counters; 404 |
| `POST /api/tournaments` | 201 detail; blank text → `NULL` |
| `PATCH /api/tournaments/:id` | JSON or multipart; 404 before any file write |
| `DELETE /api/tournaments/:id` | children + row in one transaction |
| `POST /api/tournaments/:id/activate` | transactional single-active swap |
| `POST /api/tournaments/:id/seed` | DTO seed; 404 missing row |
| `POST /api/tournaments/:id/clear-data` | children only; row kept |

Multipart logo contract (`PATCH`):

- `logo_1=<file>` replaces; `remove_logo_1=1` removes; neither keeps. Sending
  both is a 422 field error.
- image MIME + 10 MB max (same limits as legacy `request.file`), filename
  sanitised with `basename()` + allow-list; new file is written before the DB
  update, so a failed write leaves the old URL intact. Old files are never
  deleted (legacy kept them too).
- The legacy screen had no remove control, so the UI keeps keep/replace; the
  remove intent is API-tested and ready for a future control.
- Uploads directory is injectable (`uploadsDirectory`) so tests never write to
  `public/uploads`.

Client behaviour:

- create/edit/list use `useMutation`; buttons disable while pending
  (`isPending` + mutation variables), so a double click sends one write.
- create/edit navigate with TanStack Router and keep typed input on failure;
  server `fields` render next to the offending input.
- activation invalidates the whole `['tournaments']` tree (sidebar + list);
  text edits invalidate the id-scoped detail and the list. No query key mixes
  two tournament ids. Writes are never retried blindly (mutation retry 0).

Evidence:

| Check | Result |
|---|---|
| `bun run typecheck` | pass |
| `bun test tests/modules` | route/multipart 28 pass; entrypoint 5 pass; browser 2 pass |
| `bun test` (full) | **647 pass / 19 fail / 666** — the same 19 fixture/clock failures as baseline, no new failure |
| `bun run web:build` | pass |
| Browser flow (built SPA, disposable DB) | list → create (`POST 201`) → edit (`PATCH 200`) → activate (`POST 200`, badge updates) → real reload persists tempat + active badge → reactivate original → delete (`DELETE 200`, row gone); `window.__spaMarker` survived create/edit, proving no document reload; zero page errors |
| Two-tab test | tab A edit form for tournament 5 + tab B activates 6 → tab A submit PATCHes 5, leaves 6 active; DB assertions confirm |
| Multipart tests | keep/replace/remove, non-image 422, >10 MB 422, replace+remove 422, traversal filename stays inside uploads, 404 before writing |

Deliberately deferred:

- Legacy `POST /tournament/{save,update,activate,delete}` and the two
  state-changing GETs (`seed`, `delete-data`) still exist for old links but no
  React caller uses them. They keep the same-origin guard and are removed in
  Phase 7 after the final caller audit. No new UI consumes them.
- Automated duplicate-click assertion: prevented by `disabled={isPending}` and a
  single mutation; the browser run does not simulate a rapid double click yet.
- A failed DB write *after* a successful logo file write leaves an orphan file
  (the old URL stays valid). Deliberate: deleting uploaded files would diverge
  from legacy and complicate rollback. Documented, not tested by fault injection.

Rollback: revert the four screen files and delete `web/src/features/tournaments`;
the legacy routes and handlers still work. API rollback is the single `.use()`
line in `src/modules/api.ts`.

### Phase 3 — in progress

#### Kategori slice — complete (2026-12-12)

Goal: category CRUD through typed endpoints without changing ownership,
required fields or the master tables' meaning.

Landed:

| File | Purpose |
|---|---|
| `src/modules/categories/{routes,service}.ts` | `/api/categories` resource routes, active-tournament resolution, ownership guard |
| `src/domain/kategori.ts` | `KategoriInUseError` + `assertKategoriNotInUse` |
| `src/http/handlers/admin.ts` | legacy delete handlers return 409 instead of cascading |
| `shared/kategori.ts` | `KATEGORI_API_PATH`, write body, resource/envelope DTOs |
| `web/src/features/categories/{queries,mutations}.ts` | list/detail keys and mutations |
| `web/src/screens/kategori/*` | list dialog + seni create/edit/delete call `/api/categories` |
| `tests/modules/categories.test.ts` | 15 route tests |
| `tests/domain/admin/kategori.test.ts` | domain delete-guard test |

Endpoints:

| Verb + path | Result |
|---|---|
| `GET /api/categories` | active tournament + KONTINGEN/KELAS groups + seni rows (existing screen DTO) |
| `POST /api/categories` | 201 row; `type` + `nama` (+ `jenis` for `SENI`) |
| `GET /api/categories/:type/:id` | one row (used by the seni edit screen) |
| `PATCH /api/categories/:type/:id` | rename (+ `jenis` for SENI); body `type` must equal the path |
| `DELETE /api/categories/:type/:id` | 200 for an unused row |

Rules and decisions:

- **Ownership:** the row must belong to the active tournament, otherwise 404 —
  ids from another tournament cannot be read, edited or deleted. Uniqueness
  conflicts map to `409 CONFLICT`.
- **Required type/jenis:** `SENI` requires `jenis`; the other three reject it.
  Unknown types are a 422 params error, not the legacy `new undefined()` crash.
- **Destructive delete fixed (D8 in `docs/DEVIATIONS.md`).** The clean schema
  cascaded `pesilat`, `undian` and `pertandingan` on category delete. Deleting
  "A Putra 1" would have removed its 5 participants, its draw and its matches in
  one click. The domain now refuses when any dependent row exists; the API
  answers `409`, the legacy handler returns the same message. Unreferenced rows
  still delete. This is the one intentional visible change in this slice.
- **Seni delete is no longer a GET.** The list's `/kategori-seni/delete/:id`
  anchor became a typed `DELETE` mutation; the legacy GET route still exists for
  old links (same-origin guarded) and is removed in Phase 7.
- **Test DB isolation hardened.** `tests/setup.ts` points the test process at a
  disposable import of the golden seed when `DB_PATH` is unset, so in-process
  suites cannot open `data/digisilat.sqlite`. The earlier runtime-DB writes came
  from ad-hoc `/tmp` browser scripts that set `DB_PATH` *after* a static import
  had already resolved `config.ts`; server tests use a subprocess with `DB_PATH`
  in its environment. Restored with `bun run db:seed --force`; the full suite now
  runs before/after with the runtime DB unchanged (verified by querying the
  tournament/`kontingen` rows).

Evidence:

| Check | Result |
|---|---|
| `bun run typecheck` / `bun run web:build` | pass |
| `bun test tests/modules/categories.test.ts` | 15 pass |
| `bun test tests/modules/boundary.test.ts` | 2 pass (malformed JSON → 400, unexpected DB error → generic 500 with no SQL) |
| `bun test tests/domain/admin/kategori.test.ts` | 13 pass, 1 pre-existing fixture failure |
| Browser flow (built SPA) | `/kategori`: add → rename → delete a Kontingen; `/kategori-seni/create` → create → delete a Seni row; POST/PATCH/DELETE `/api/categories` observed; no page errors |
| Full `bun test` | **666 pass / 19 fail / 685**, exactly the documented fixture/clock failures; no category failure |

#### Participants slice — complete (2026-12-12)

Goal: registration writes without changing eligibility or group membership.

Landed:

| File | Purpose |
|---|---|
| `src/modules/participants/{routes,service}.ts` | list/options/form reads + single/group writes |
| `src/domain/peserta.ts` | `PesertaInUseError` + `assertPesertaNotInUse` |
| `src/http/handlers/admin.ts` | legacy delete answers 409 instead of cascading a draw slot |
| `shared/peserta.ts` | typed paths, write bodies, resource/group/command envelopes |
| `web/src/features/participants/{queries,mutations}.ts` | API URLs, keys and mutations |
| `web/src/screens/peserta/*` | form, bulk form, delete hook and list links migrated |
| `tests/modules/participants.test.ts` | 19 route tests |
| browser suite | create/edit/delete tanding + bulk group + seni + official |

Endpoints:

| Verb + path | Result |
|---|---|
| `GET /api/participants/:type` | list payload (same DTO as the old screen) |
| `GET /api/participants/:type/options` | create-form options, `pesilat: null` |
| `GET /api/participants/:type/:id` | edit payload; 404 missing |
| `POST /api/participants/:type` | 201 resource; type comes from the path |
| `PATCH /api/participants/:type/:id` | partial update; omitted relations kept |
| `DELETE /api/participants/:type/:id` | 200 undrawn; 409 when already drawn |
| `GET /api/participants/groups/:type/options` | bulk-form options |
| `POST /api/participants/groups/:type` | 201 `{inserted, participants}` in one transaction |

Rules and decisions:

- **Path type, not a hidden body field.** `tanding` requires `kelas_id` +
  `kontingen_id`; `seni` requires `kategori_seni_id` + `kontingen_id`; `official`
  allows null relations. Every referenced master must belong to the active
  tournament (422 with the offending field). Empty selects become `null`, never
  `''`/`0` (the legacy INTEGER-FK crash was already fixed in the domain).
- **PATCH merges before validating.** Omitted relations keep the stored value, so
  an official rename cannot silently clear kontingen/jabatan.
- **Bulk groups are atomic.** All members are validated before one transaction;
  a bad member reports `members/<index>/<field>` and inserts nothing.
- **Drawn participants cannot be deleted (D9).** `peserta_undian` cascades on
  delete while bracket matches reference the row by id, so deleting a drawn
  athlete would break the bracket. The API answers 409; undrawn participants and
  officials still delete. Legacy handler returns the same message.
- **No legacy mutation helpers on these screens.** `submitGroupForm.ts` is
  deleted; `submitLegacyForm`/`postLegacyJson` are no longer imported by
  `web/src/screens/peserta/*`. Internal links use TanStack Router `Link`.
- Uploads/imports: the route inventory has no peserta upload/import route, so
  the plan's upload-failure criterion is not applicable to this slice.

Evidence:

| Check | Result |
|---|---|
| `bun run typecheck` / `bun run web:build` | pass |
| `bun test tests/modules/participants.test.ts` | 19 pass |
| `bun test tests/modules` | 89 pass / 0 fail (6 files, incl. 4 browser flows) |
| `bun test tests/domain/admin/peserta.test.ts` | guard + update + group tests pass |
| Browser flow (built SPA, disposable DB) | tanding create/edit/delete, bulk group create, seni create/delete, official create/delete; POST/PATCH/DELETE `/api/participants*` observed; zero page errors |
| Full `bun test` | **686 pass / 19 fail / 705** — the same documented fixture/clock failures, no registration failure |

Phase 3 exit checklist:

- Valid and invalid registrations: tested (required relations, empty select,
  unknown type, missing row).
- Cross-tournament ids: tested for kontingen/kelas/kategori/jabatan and for
  participant rows themselves.
- Failed group edits: one bad member inserts nothing and names the member index.
- Deletion with dependents: drawn participant → 409 (D9); undrawn → 200.
- Persisted membership/order: route tests compare inserted rows and order.
- No migrated screen calls legacy mutation helpers.

Compatibility still mounted (Phase 7 removal, no React caller): the four
`/api/v2/screens/peserta*` loaders (kept so old bookmarks/tests still work) and
the legacy POST routes `/peserta/{save,update,delete}/:type`,
`/peserta/save-group/:type`, `/peserta/save-group-seni`, plus the state-changing
GET `/kategori-seni/delete/:id`. They keep the same-origin/CSRF guards.

### Phase 4 — draws and schedules — complete (2026-12-12)

Goal: make every draw/schedule change explicit, retry-safe and conflict-aware,
without moving existing brackets or completed results.

Landed:

| File | Purpose |
|---|---|
| `src/modules/draws/{routes,service}.ts` | redraw, lock, export with ownership + active tournament |
| `src/modules/schedules/{routes,service}.ts` | generate/settings/match PATCH/resets for both disciplines |
| `shared/{undian,jadwal}.ts` | typed paths/bodies/envelopes; match rows gain `version` |
| `src/domain/jadwal-tanding.ts` | schedule edits advance `version` (optimistic token) |
| `src/domain/jadwal-seni.ts` | same for seni pool/performer edits |
| `web/src/features/{draws,schedules}/mutations.ts` | typed writes + query invalidation (and refetch on 409) |
| `web/src/router.tsx` | URLSearchParams search serialization + undian `validateSearch` |
| `web/src/screens/undian/*` | draw/lock/export migrated; lock is POST, not GET |
| `web/src/screens/jadwal/*` | generate/settings/Atur/reset migrated; start/stop stay Phase 6 |
| `tests/modules/{draws,schedules}.test.ts` | 10 + 10 route tests |
| browser suite | draw + lock, Atur/reset/setup for both disciplines |

Endpoints:

| Verb + path | Result |
|---|---|
| `POST /api/draws` | redraw one class/category; locks are left untouched |
| `POST /api/draws/:id/lock` | idempotent lock; returns the undian row |
| `POST /api/draws/:id/export` | writes XLSX; `filename: null` when no sheet |
| `POST /api/schedules/tanding/generate` | one transaction; `already-generated` on retry |
| `PATCH /api/schedules/tanding/settings` | arena count (`>= 0`) |
| `PATCH /api/schedules/tanding/matches/:id` | partai/arena, PATCH merge, `version` guard |
| `POST /api/schedules/tanding/reset` | arenas 0, matches back to `BELUM_DIMULAI` |
| `POST /api/schedules/seni/generate` | idempotent schedule generation |
| `PATCH /api/schedules/seni/settings` | pool count (`>= 1`) |
| `PATCH /api/schedules/seni/matches/:id` | pool/penampil, merge + `version` guard |
| `POST /api/schedules/seni/reset-pool` | pools cleared, numbers kept |
| `POST /api/schedules/seni/reset-penampil` | performer numbers cleared, pools kept |

Rules and decisions:

- **Active tournament + ownership first.** Writes answer 409 without an active
  tournament; a draw class/category from another tournament is 422 on
  `kategori_id`; a match/undian id from another tournament is 404.
- **Generation is idempotent.** A second call returns
  `{generated:false, reason:'already-generated'}` instead of duplicating rows.
  The tanding path generates from `collectBracketUndians` in one transaction;
  the domain's BYE/phantom/fallback rules are untouched (see
  `docs/BYE_TEMPLATES.md`).
- **PATCH keeps omitted fields.** `updatePartai`/`updatePartaiSeni` still write
  every column, so the service merges the stored row before writing.
- **Stale edits are rejected (new).** Match rows expose `version`; every schedule
  edit increments it; a PATCH carrying an old version answers `409 CONFLICT`.
  The client refetches on that error so the dialog shows the latest state before
  resubmission. This protects a schedule edit from overwriting a match whose live
  state changed in the meantime.
- **No state-changing GETs on the migrated screens.** Lock/reset/generate are
  POSTs; draws and schedule writes invalidate their queries instead of reloading
  the page. Start/stop and winner announcements remain the Phase 6 live actions.
- **Search params were silently broken.** TanStack Router's default JSON search
  parser turned `?kelas=3` into the number 3 (so `useSearch` dropped it) and
  stringified it back as `?kelas="3"`. The router now uses URLSearchParams and
  the undian routes declare `validateSearch`, so the frozen `?kelas=` /
  `?kategori=` URLs work and the class filter loads the table again.
- **Export tests never write the repo.** `exportedDir` is injectable on the API
  module; tests use a temp directory. Export still returns the legacy
  `exported/<file>.xlsx` path for `/file/download`.
- Draws use the domain RNG injection for deterministic tests; the HTTP endpoint
  keeps `Math.random` (legacy behaviour).

Evidence:

| Check | Result |
|---|---|
| `bun run typecheck` / `bun run web:build` | pass |
| `bun test tests/modules/draws.test.ts` | 10 pass |
| `bun test tests/modules/schedules.test.ts` | 10 pass (409 stale version, idempotent generation, resets) |
| `bun test tests/modules` | 95 pass / 0 fail (8 files, 6 browser flows) |
| `bun test tests/domain/schedule` | 105 pass / 1 pre-existing fixture failure |
| Full `bun test` | **707 pass / 20 fail / 727** — 19 unique failures, all the documented missing-fixture/clock ones; the 20th is the known intermittent token test |
| Runtime DB | active 5, `jadwal_generated=1`, `jadwal_seni_generated=1`, arenas 2, pools 2 — unchanged by the suite |

Phase 4 exit checklist:

- Odd counts / powers of two / BYEs / phantoms: covered by the bracket matrix
  `n = 2..20` and the template invariants (domain schedule suite).
- Multiple pools and arenas: covered by `updatePool`/`updateGelanggang` tests and
  the browser Atur/reset/setup flow.
- Duplicate requests: generation returns `already-generated`; lock is idempotent.
- Concurrent edits: stale `version` → 409, latest row is refetched.
- Rollback midway: generation runs in one transaction; rollback is covered by the
  bracket generation tests.
- Both disciplines: tanding bracket/arena and seni pool/performer paths tested.

### Phase 5 — next

Recaps, print and exports: read the rekap/print/export inventory, then migrate
juara/medali data, DOCX/PDF/XLSX handlers and the `/file/download` path to typed
commands with direct binary responses. Keep the 501 documented for
`rekap-medali-seni`; verify filenames and generated files against fixtures
(never into the real `exported/` directory).
