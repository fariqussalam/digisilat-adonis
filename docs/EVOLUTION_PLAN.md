# Evolution plan — React UI, realtime v2, draw engine v2, query layer v2

Status: **living plan** (started 2026-12-10). Phase 1 and the React cutover are
**done** (2026-12-11, tag `v1.0.0`); realtime v2 (§5, Phase 3) is **delivered**
(2026-12-11). Draw engine v2 (C) and query layer v2 (D) have **not started**.
Branch `rewrite`.
Owner: lead. Reviewers: product owner, tournament operations.

This document combines four requested initiatives with the code review that was
done after the parity rewrite landed:

1. replace the jQuery/Edge frontend with **React**,
2. re-architect the **Socket.IO** layer,
3. revisit the **tournament draw / bracket / schedule generation** logic,
4. revisit the **database querying** layer.

It builds on, and in one important point supersedes, the existing docs:

| Document | Relationship |
|---|---|
| `docs/REWRITE_PLAN.md` | runtime/architecture decisions (D1–D9) stay valid. Its **§3 "frozen UI" contract is retired by this plan** — the UI is now expected to change, in a controlled way. |
| `docs/DEVIATIONS.md` | the accepted deviations remain in force until the area they describe is rewritten. Security deviations (S1–S3) must never regress. |
| `docs/SECURITY.md` | the P0/P1 backlog is pulled into Phase 1 (auth + hardening) below. |
| `docs/PERFORMANCE.md` | baseline numbers and query budgets are reused as the query-layer acceptance criteria. |
| `docs/audit/01–08` | still the reference for legacy behaviour; every legacy quirk that is *kept* or *dropped* during this evolution must be listed here first. |

Implementation status lives in `docs/EXECUTION_LOG.md`. As of 2026-12-11 the
frontend workstream (A) landed ahead of schedule: **every page is React**, the
Edge renderer and jQuery/DataTables are gone, and `docs/REACT_FULL_MIGRATION.md`
supersedes the per-area cutover described in Phase 2. Realtime v2 (§5, Phase 3)
landed 2026-12-11 ([`REALTIME_V2.md`](REALTIME_V2.md)); C and D have not started.

---

## 0. Executive summary

The rewrite produced a clean, parity-verified backend and a frozen legacy UI.
Keeping the UI frozen was the right tool to prove the backend; it is now the
main drag on the product. The next step is to **own the frontend**, **own the
realtime protocol**, **own the tournament rules**, and **own the query layer** —
in that order of user-visible value, with the draw engine able to proceed in
parallel.

Four workstreams, one shared foundation:

| # | Workstream | Outcome | Rough effort* |
|---|---|---|---|
| A | **React frontend** | Vite + React + TypeScript SPA over a JSON API; same URLs, same screens, same workflows; jQuery/Bootstrap bundles retired | 10–14 weeks |
| B | **Realtime v2** | typed, ack'd, versioned protocol; server-authoritative match + timer state; role/match/judge-capability tokens (real auth still deferred); legacy events mapped during transition | 5–7 weeks |
| C | **Draw & schedule engine v2** | explicit draw → lock → generate state machine, deterministic/replayable draws, unified bracket algorithm, auto pool/gelanggang assignment | 4–6 weeks |
| D | **Query layer v2** | aggregate-scoped query modules, projections, settings cache, query-plan gate, no `select *` on hot paths | 4–6 weeks |
| — | **Foundations** (Phase 1) | API seam + shared contracts + SPA pilot + handler hygiene. **Auth deferred** (for now); CI/lint/hardening deferred (local app) | 3–4 weeks |

\* Estimates are for one experienced full-stack engineer; the workstreams are
largely parallelisable. A 2–3 person team can compress the critical path to
roughly **4–5 months**; one person should plan for **7–9 months** including
stabilisation. Re-estimate after the Phase 1 spike.

**Recommended order**

```
Phase 1  API seam, shared contracts, SPA pilot ......... 3–4 w    ┐
Phase 2  React admin areas ............................ 6–8 w    │ React
Phase 3  React live screens + realtime v2 ............. 6–8 w    ┘
Phase 4  print/PDF + exports UI ....................... 2–3 w
Phase 5  draw engine v2 ............................... 4–6 w  (parallel from Phase 1)
Phase 6  query layer v2 ............................... 4–6 w  (parallel from Phase 2)
Phase 7  retire legacy UI + oracle .................. 1–2 w
```

Phase 0 and its security items H1–H5 are **deferred**: this is a LAN-local
application, and auth (which those fixes were folded into) is itself deferred for
now. Keep them on the hardening checklist; do not lose them. The API is additive
and unauthenticated exactly like the current app, so it does not widen the
exposure beyond what already exists on the LAN.

Hard rule for every phase: **the tournament must remain usable on a LAN with
tablets** at the end of the phase. No big-bang cutover, no phase that leaves the
live scoring screens half-migrated.

---

## 1. Starting point (measured)

Baseline from the review of `32a9fc6`:

| Property | Value |
|---|---|
| Source | 16,685 lines `src/`, 30,502 with tests/scripts |
| Routes | 73 in `src/routes/manifest.ts` (68 distinct handlers, all registered) |
| Templates | 46 Edge views, 22 `<form>` elements |
| Assets | `public/` 206 files / 17 MB: `app.js` 1.6 MB, `datatables.js` 977 KB, `app.css` 405 KB, `jquery-3.5.1.min.js` 88 KB, `socket.io.min.js` 63 KB |
| Live-screen JS | 19 readable jQuery modules in `public/pertandingan/assets/js/modul/` (~160 KB) — **the only frontend source that exists** |
| Admin JS | `public/js/digisilat-admin.js` (readable, DataTables/select2 init) + the compiled `app.js` bundle (source-less) |
| DB | 19 STRICT tables (`tournament`, `kelas`, `kategori_seni`, `kontingen`, `jabatan`, `pesilat`, `pesilat_seni`, `anggota_seni`, `officials`, `settings`, `undian`, `peserta_undian`, `pertandingan`, `kualifikasi`, `eliminasi`, `pertandingan_seni`, `tanding_penilaian`, `seni_penilaian`, `legacy_ref`) |
| Tests | 489 pass / 0 fail, typecheck clean, coverage 80.4 % lines / 75.7 % funcs |
| Realtime | 16 handled client→server events (+ legacy events that are deliberately unregistered no-ops), rooms `${type}-${id}`, no auth, no acks |
| Deviations | 5 security, 7 data-integrity, 9 legacy-bug fixes, 4 error-state, 6 visible, 4 operational (`docs/DEVIATIONS.md`) |

Route surface by area (useful for frontend planning): `pertandingan` 27,
`peserta` 12, `tournament` 9, `kategori-seni` 6, `undian` 6, `kategori` 4,
`tanding` 4, `seni` 3, `file` 1, `root` 1.

### 1.1 What the freeze bought, and what it costs

The freeze made the backend provable: byte-identical HTML against a live Adonis
4.1 oracle, 0-pixel screenshots, service/socket/DB parity. That is exactly the
regression net we want while replacing the frontend. The cost:

- no frontend source for the admin bundle (1.6 MB of compiled webpack), so
  **admin behaviour has to be re-derived** from templates, routes and the
  readable `digisilat-admin.js` — it cannot be ported;
- every admin interaction is a full page reload with server-rendered forms;
- the live screens are jQuery + easytimer + `io()` per page, with timer state
  living only in the client (`public/pertandingan/assets/js/modul/tanding-timer.js`);
- 16 MB of dead-weight bundles (Bootstrap 4 + DataTables + select2 + sweetalert
  + vex + bootbox + bracket + mustache + underscore + odometer) that cannot be
  rebuilt or tree-shaken;
- accessibility, tablet ergonomics and error handling are frozen at 2018 level.

---

## 2. What stays, what unfreezes

The backend contract remains the product's compatibility guarantee. The frontend
contract changes from *"byte-identical markup"* to *"same screens, same flows,
same URLs, same data"*.

| Contract | Before | After this plan |
|---|---|---|
| URLs / route names | frozen | **frozen** (tablets, QR codes, printed links, bookmarks) |
| Form field names / JSON shapes | frozen | **frozen while a page is still server-rendered**; new JSON API is additive and versioned (`/api/v2`) |
| Export filenames and formats | frozen | **frozen** (XLSX/DOCX/PDF generated server-side, unchanged) |
| Socket event names / payloads (v1) | frozen | **kept until the last jQuery screen is retired**; v2 runs beside it |
| Redirect status (302) | frozen | preserved on legacy routes; SPA navigation is client-side |
| Rendered DOM | byte-identical | **new DOM, same visual design**; verified by screenshot regression + E2E |
| CSS classes / layout | frozen | Phase 2 reuses `app.css` classes for visual parity; own style layer afterwards |
| Accessibility / responsiveness | legacy | now in scope |
| Timestamps | `YYYY-MM-DD HH:mm:ss` Asia/Jakarta | unchanged |
| DB schema | normalised, STRICT | additive only in Phases 1–4; breaking cleanups in Phase 6 with importers for old DBs |

**URLs are non-negotiable.** The live screens are opened from printed QR
codes and bookmarks (`/tanding/gelanggang/1/display`,
`/seni/tunggal/juri?…`). React must serve the same paths, so the router must be
seeded from the same manifest and the server must fall back to the SPA shell for
exactly the routes the UI owns.

**The oracle stays until Phase 7.** While React areas are cut over, the legacy
app can still be booted (`legacy/harness/`) to capture screenshots and
behaviour for any area that is not yet migrated. The `scripts/verify.sh` gate
applies to **unmigrated** routes only; migrated routes get the new gates (§10).

---

## 3. Findings carried into this plan

These came out of the post-rewrite review and are not optional nice-to-haves;
they are defects or infrastructure gaps that will be inherited by the new
frontend unless fixed first.

### 3.1 Verified defects (folded into the deferred hardening pass)

| ID | Severity | Problem | Evidence | Fix |
|---|---|---|---|---|
| H1 | **High** | Arbitrary file write via upload filename: `src/http/body.ts:144` joins the client filename into the destination path, and `src/domain/uploads.ts:53` prefixes a 12-char UUID to it. `..` segments escape `public/uploads/`. | Reproduced: a file named `../../../../tmp/pwn-check/escaped.txt` written outside the uploads directory. | `basename()` + reject `/`, `\`, NUL, control chars in `move()` **and** `storeUploadedImage`; regression test. |
| H2 | **High** | Stored XSS: upload validation trusts the declared MIME (`image/*`), the file is stored under its client extension, and `src/static/index.ts:50` derives `Content-Type` from the extension. | Reproduced: `evil.html` sent as `image/png` was accepted and served as `text/html; charset=utf-8`. | Extension allow-list derived from magic bytes; serve `/uploads/*` with `Content-Disposition: attachment` + `nosniff`, or store under a normalised extension. |
| H3 | **High** | `APP_BASIC_AUTH` does not cover Socket.IO: `src/server.ts:101` routes `/socket.io/*` to the engine before `handle()` (gate at `src/app.ts:237`). | `GET /` → 401 with the gate on; `GET /socket.io/?EIO=4&transport=polling` → 200 without credentials. | Apply `basicAuthAllows()` in the socket branch; v2 will replace this with real socket auth anyway. |
| H4 | Medium | Docker `HEALTHCHECK` calls `/` and treats 401 as unhealthy, so enabling the documented auth gate flaps the container. | `Dockerfile:115` + gate behaviour. | Unauthenticated `/health` (new URL, outside the frozen surface) or accept 401. |
| H5 | Medium | Baked-in `APP_KEY` default in the image. | `Dockerfile:40`. | Remove the default; fail fast in the entrypoint when `APP_KEY` is unset or the dev value. |

### 3.2 Infrastructure and debt

| # | Finding | Impact | Where it is handled |
|---|---|---|---|
| H6 | No CI: no `.github/workflows`, no lint/formatter, no coverage threshold, no dependency audit | the parity gate runs only by hand; regressions land silently | deferred (post-Phase 1) |
| H7 | `db:generate` does not chain `strictify.ts`; future table migrations silently lose `STRICT` | data integrity quietly weakens | Phase 1 (auth migration needs STRICT) |
| H8 | `src/db/repos.ts` is 1,949 lines / 124 exports; 22 unreferenced (11 fully dead, ~114 lines) | navigation cost, dead surface | Phase 6 |
| H9 | Handler helpers duplicated: `scalar()` ×4, `activeTournamentId()` ×3, `toId()` ×3 | drift risk | Phase 1 |
| H10 | Handler names are bare strings; only 3 of 68 are asserted registered | a typo becomes a runtime 501 | Phase 1 |
| H11 | `noUncheckedIndexedAccess` is off while the code indexes form/query values everywhere | latent undefined bugs | Phase 1 |
| H12 | Handler auto-discovery logs and continues on import failure | a broken module silently 501s in production | Phase 1 |
| H13 | Edge template compile cache disabled (`src/views/index.ts`); measured **1.85 ms → 0.12 ms per render** with `configure({cache:true})` | free 15× render win for the remaining server-rendered pages | Phase 6 (production only) |
| H14 | Doc drift: README said 478 tests (actual 489); `SECURITY.md` P0 #2 said the Basic Auth env "does nothing" | misleading operators | **Resolved 2026-12-11** (docs re-synced after the React cutover) |
| H15 | Stale live-screen states: timer lives only in the browser; reloading a `timer` page loses the clock; `refresh` is the only sync mechanism; no ack/sequence | the core reason for realtime v2 | **Fixed 2026-12-11** — realtime v2: `match_timer` + server clock, versioned `state`, `sync` on reconnect/gap, outbox acks |
| H16 | the 9 state-changing GET routes are invoked from plain `<a href>` links / `$.get` in the frozen UI, so they cannot become POST forms; CSRF covers POST only | architecture constrained by the frozen markup; React removes the constraint | Phase 2 |
| H17 | `/rekap-juara` still issues one batch per class (74 statements on the 8-class synthetic DB); socket payload path is 7–19 statements per event; `select *` drags the inert `data_*` blobs | latency and I/O at scale | Phase 6 |
| H18 | Dead config: `limits.imageTypes`, `config.isDev`, `paths.legacyDb`, `session.cookieName` | confusion | Phase 6 |
| H19 | `socket.io-client@4.1.3` in devDeps vs server 4.8.4 | test client skew | **Fixed 2026-12-11** — root devDependency bumped to `socket.io-client@4.8.4`, matching the web workspace and the server |

---

## 4. Workstream A — React frontend

### 4.1 Inventory (what actually has to be rebuilt)

| Area | Views | Screens / notes | Complexity |
|---|---|---|---|
| Index | 1 | landing page (no active-tournament state) | low |
| Tournament | 3 | list / create / edit (logo upload, 2 logos) | low |
| Kategori | 3 | tanding list, seni create/edit | medium (nested tables, selects) |
| Peserta | 7 | tanding, seni, official, create, edit, bulk create per group (tanding/seni) | **high** (bulk forms, arrays, group logic) |
| Undian | 3 | tanding draw, seni draw, bagan (bracket canvas) | **high** (drag bracket, lock/redraw, export) |
| Jadwal tanding | 1 | schedule table + bracket info modal, generation | medium |
| Jadwal seni | 1 | schedule table, pool assignment | medium |
| Rekap | 2 | juara, medali (+ XLSX/DOCX/PDF export) | low–medium |
| Tanding live | 5 | admin, dewan, display, juri, timer | **very high** (real-time, timer, scoring) |
| Seni live | 14 | admin, jadwal, 3 disciplines × (dewan/display/juri/timer) | **very high** (3 scoring models) |
| Partials | 3 | flash, mustache, announcement modal | low |
| Layouts | 3 | admin shell, gelanggang shell, competition shell | medium |

Total 46 views, 22 forms, 19 live-screen modules. The live screens are 75 % of the risk: they
are the only place where user actions mutate scores in real time.

### 4.2 Target architecture

```
web/                                  new workspace (Vite, independent of src/)
├── src/
│   ├── app/            router, query client, auth gate, error boundary
│   ├── routes/         one file per screen, mirrors src/routes/manifest.ts
│   ├── screens/        tournament/, kategori/, peserta/, undian/, jadwal/,
│   │                   rekap/, tanding/, seni/
│   ├── live/           realtime client (v2), per-screen state machines
│   ├── components/     tables, forms, modals, selects (Bootstrap-4 classes in phase 2)
│   ├── api/            typed fetch client generated from shared schemas
│   └── styles/         legacy app.css + incremental design tokens
├── vite.config.ts
└── package.json
shared/                               new workspace: zod schemas + inferred types
├── live/               v2 event contracts (client & server import the same file)
├── api/                request/response schemas per endpoint
└── domain/             enums: status, jenis, alasan_kemenangan, roles
```

**Stack:** React 19, TypeScript, Vite, TanStack Router, TanStack Query,
Zustand (live-screen state only), zod (schemas), socket.io-client 4.8,
Vitest, Playwright.

Why not Next.js / SSR: the Bun server already exists and owns auth, sockets and
exports; the app is a LAN tool with no SEO. SSR buys nothing except print pages,
which we can render separately (§4.6). A Vite SPA keeps the deploy a static
directory plus the existing server.

Why TanStack Router: typed routes generated from the manifest; the URL contract
(§2) becomes a compile-time list instead of string literals.

### 4.3 Rendering and routing strategy

**Preserve every URL.** The SPA owns exactly the routes the UI renders; the
server keeps the API, sockets, static assets, exports, and print/PDF routes.

Request pipeline after cutover (per area, see §4.7):

```
GET /tanding/gelanggang/1/display
   ├─ if path is owned by React and not an /api, /socket.io, /print, /exported, /uploads path
   │    └─ serve web/dist/index.html (SPA shell, immutable asset hashes)
   └─ else legacy pipeline (Edge / handlers)

GET /api/v2/live/tanding/1      → JSON (match state, scores, timer)
POST /api/v2/tanding/score      → JSON (mutate, versioned)
```

The route→owner mapping lives in **one file** (`src/http/react-manifest.ts`)
generated from `src/routes/manifest.ts` plus a per-area flag
(`REACT_AREAS=tournament,kategori,…`). That gives a per-area kill switch during
migration and keeps the server as the single source of truth for what is
server-rendered.

### 4.4 API design principles

- `/api/v2` is **additive**: legacy form POSTs keep working until their page is
  migrated.
- **Screen-shaped reads**: one endpoint per screen returns exactly its data
  (`GET /api/v2/screens/jadwal-tanding?kelas=`), composed by the existing domain
  payload functions. Do not let the client re-derive scores/brackets — the same
  server composers that back the frozen payloads remain authoritative.
- **Resource-shaped writes**: `POST /api/v2/tournaments`, `PATCH …/kelas/:id`,
  `POST …/undian/:id/draw`, etc. Zod-validated, returning the updated resource
  and a `version`.
- Errors: `{ error: { code, message, details? } }` with stable codes; 400/401/
  403/404/409 (conflict)/422 (rule violation)/429.
- Pagination for lists that can grow (`peserta`, `pertandingan`): cursor +
  `limit`; the current tables render everything, which is fine for a seeded
  tournament and not for a 1,200-athlete one.
- ETag/Cache-Control on immutable exports; no caching on live state.
- The API is same-origin only. No CORS.

### 4.5 Live screens (the hard part)

The five tanding screens and twelve seni screens share one model:

- the server holds the match state (round, scores, winner, status) and the
  timer state (v2, §5.4);
- each client role subscribes to one match room and renders a projection of
  that state (`display` = read-only, `juri` = own entries, `dewan` = all +
  commands, `timer` = timer controls + round);
- every mutation is an event with an idempotency key and an ack carrying the
  resulting version; the client reconciles by version, never by "refresh".

React shape per screen:

```
<LiveProvider matchId role>
  <MatchHeader/>          // kelas, athletes, round
  <TandingScoreboard/>    // per-judge totals, penalties (display/dewan)
  <JudgePanel/>           // only role=juri, only own judge number
  <Timer/>                // server-derived countdown
  <AnnouncementModal/>    // dewan only
</LiveProvider>
```

Timer rendering must interpolate locally between server updates (a 1 s tick from
a `startedAt` + `duration`), with a periodic `sync` correction — never rely on
client-only state as today.

### 4.6 Print, PDF and exports

- XLSX/DOCX generation stays server-side and unchanged (`src/exports/*`).
- PDF export currently loads a page URL into Chromium. React pages are
  client-rendered, so `printed_url` must point at a **server-rendered print
  route** (`/print/...`) that renders the same content without the SPA runtime.
  Two options, pick one in Phase 4:
  1. keep the Edge print templates for print only (smallest change), or
  2. server-render the React print component with `renderToString`.
  Recommendation: (2) once the print screens are rebuilt, (1) if time-boxed.
- The RSC/SSR question does not affect the SPA otherwise.
- `printed_url` same-origin validation (deviation S2) stays.

### 4.7 Migration strategy (strangler fig, per area)

1. **Shell first.** Ship the React shell + auth + one trivial screen (rekap
   medali, read-only) behind `REACT_AREAS=rekap`. Prove routing, auth, API,
   screenshots, and deployment.
2. **Admin areas** in dependency order: tournament → kategori → peserta →
   undian → jadwal → rekap. Each cutover replaces the area's routes and keeps
   the legacy route code for a release behind the flag.
3. **Live screens** in discipline order: tanding display → tanding juri →
   tanding dewan/timer → tanding admin → seni (tunggal, regu, ganda in parallel
   per screen).
4. **Retire** Edge templates and `public/` bundles area by area only after the
   screenshot + E2E suites are green for two consecutive releases.

The legacy pipeline stays untouched and is the fallback when a flag is off. That
is what makes the migration reversible.

### 4.8 Styling

Phase 2 reuses `public/css/app.css` (Bootstrap 4 + theme) and the legacy class
names so screenshots stay comparable; new components may not introduce a second
design system. A later design pass can introduce tokens and Tailwind/CSS Modules,
but that is a **separate, visual-only project** — do not combine a redesign with
the functional migration, or the screenshot gate becomes meaningless.

### 4.9 Test strategy and gates

| Layer | Gate |
|---|---|
| Components | Vitest + Testing Library; forms, tables, modals |
| Screens | Playwright: one E2E per user flow (create tournament → class → athlete → draw → generate → scoring → announcement → recap); run against the real Bun server |
| Visual | Playwright screenshots at 1280×800, 768×1024 and 390×844, compared against baselines captured from the **legacy app** before cutover; 0-pixel tolerance for phase-2 screens |
| API | Contract tests from the shared zod schemas; property tests for the replay/idempotency rules |
| Accessibility | axe-core in Playwright; keyboard-only flows for scoring screens |
| Perf | Lighthouse/route timing budgets: admin page interactive < 2 s on the arena Wi-Fi profile; live screen update < 150 ms p95 |

### 4.10 Risks

| Risk | Mitigation |
|---|---|
| Admin bundle behaviour is not source-available | treat templates + `digisilat-admin.js` + oracle captures as the spec; Playwright record/replay of the legacy app before cutover |
| Tablet browsers in the arena are old / slow | target the oldest browser actually used (decide in Phase 1), avoid heavy polyfills, test on the real devices |
| A live screen cutover breaks a running tournament | per-area flag, dual serving, never cut over during an event; keep legacy path one release |
| Bundle size regression (current: 1.6 MB JS) | budget per route, code splitting, no jQuery |
| Print/PDF looks different | dedicated print routes, PDF byte/layout comparison before/after |

---

## 5. Workstream B — realtime v2

Status 2026-12-11 — **delivered** (implementation reference:
[`REALTIME_V2.md`](REALTIME_V2.md)). Shipped: `base64url(claims).HMAC-SHA256
(APP_KEY)` capability tokens (8 h, role + match + judge binding) minted by
`GET /api/v2/live/token`; the `/live` namespace (`sync`, typed mutations with
acks, in-memory 10-minute dedupe, 20/s burst-40 per socket, presence, persisted
timer in `match_timer`, `version` on both match tables); the React client core
(`web/src/lib/live/v2/`: token cache, socket, outbox, version-aware reducer); all
five tanding screens and every seni discipline/admin screen on v2; the chaos
suite 11/11. v1 handlers stay mounted for the parity fixtures until Phase 7.

Deviations from the target sketch below (the implementation is authoritative):
rooms are `v2:match:<id>` / `v2:match:<id>:role:<role>`; the token endpoint is
`/api/v2/live/token` (not `/:matchId/token`) and returns the standard `{ data }`
envelope; there is no `announcement` S→C event (`match:finish` carries
winner + reason and screens read `state`); `match:finish` omits a `scores`
field (the legacy payload still carries the scores); the durable
`scoring_event` table and `audit_log` are **not** implemented (in-memory dedupe
only); tokens are capabilities, not authentication (decision 12.1.3 stands).

### 5.1 Current implementation (v1, frozen)

- `src/realtime/index.ts`: Socket.IO 4.8 bound to `@socket.io/bun-engine`;
  handshake reads `?type=&pertandinganId=` and joins `${type}-${id}`.
- `src/realtime/handlers.ts`: `registerSocketHandlers()` is a 269-line switch over
  16 handled live events plus legacy events that are deliberately left
  unregistered as no-ops (`koneksi`, `koneksi-juri`, `detilkoneksijuri`,
  `pengumuman-pemenang`, `get-data-turnamen`, `simpan-data-turnamen`).
- `src/realtime/contract.ts`: 528 lines of hand-written types.
- No auth, no acknowledgement, no sequence/version, no persistence for timer
  commands, no rate limits, no presence.
- Broadcasts go to rooms derived from the payload; `refresh-pertandingan` fans
  out `refresh` to every matching room; clients re-read whole payloads.

### 5.2 Problems to solve

1. **Trust.** Anyone on the LAN can emit `input-skor` for any match.
2. **Lost/duplicated writes on reconnect.** No client event id, no ack, no ack
   retry semantics; a flaky tablet can double-submit or lose a score silently.
3. **No authoritative state.** Timer is client-only; round and status are
   partially client-managed; a reload resets the clock.
4. **Whole-payload broadcasts.** Every keystroke sends the full match JSON to
   every screen; display and juri do redundant work and the payload path costs
   7–19 SQL statements.
5. **Stringly typed.** Event names and payload shapes exist twice (contract +
   jQuery code); no runtime validation; malformed data reaches services.
6. **Backpressure.** No per-socket limits; a stuck client or a loop can hammer
   the DB through the single writer.
7. **Observability.** No metrics for connections, event latency, rejected
   events, reconnects.

### 5.3 Target design

**Transport:** keep Socket.IO (rooms, reconnection, the frozen client bundle) and
keep `@socket.io/bun-engine` pinned, but put the transport behind
`src/realtime/transport.ts` so it can be swapped (e.g. to Bun's native
WebSocket) without touching domain services.

**Namespaces:**

| Namespace | Purpose | Auth |
|---|---|---|
| `/live` (v2) | React screens, typed, ack'd | session cookie or room token |
| `/` (v1) | untouched jQuery screens during migration | none (legacy) |

v1 and v2 share the same domain services (`src/domain/*-live.ts`) and the same
SQLite writer. v1 has no ack/version; v2 emits on the same rooms plus its own
`match:<id>` rooms, so a v1 `refresh` and a v2 `state` can coexist per match.

**Handshake (v2):**

```ts
io.of('/live').use(async (socket, next) => {
  const { role, matchId, token } = socket.handshake.auth
  // role ∈ display|juri|dewan|timer|admin
  // token: session cookie (same-origin) or short-lived room token minted by
  //        GET /api/v2/live/:matchId/token (role-scoped, 8h expiry)
  // -> attach { role, matchId, rights } to socket.data, join `match:<id>`
})
```

Scores are still accepted only from a `juri` socket bound to that match and its
judge number; `dewan` may command round/announce; `display` is read-only.

**Event contract (shared zod schema, one file for client + server):**

| Event | Direction | Payload | Ack |
|---|---|---|---|
| `sync` | C→S | `{ matchId, sinceVersion? }` | `{ version, state }` |
| `state` | S→C | `{ matchId, version, state }` | — |
| `score:add` | C→S | `{ matchId, eventId, round, side, indicator, points, label? }` | `{ ok, version }` |
| `score:remove` | C→S | `{ matchId, eventId, round, side }` | `{ ok, version }` |
| `round:set` | C→S | `{ matchId, eventId, round }` | `{ ok, version }` |
| `match:start` | C→S | `{ matchId, eventId }` | `{ ok, version }` |
| `match:finish` | C→S | `{ matchId, eventId, winner, reason, scores }` | `{ ok, version }` |
| `timer:set/start/stop/reset` | C→S | `{ matchId, eventId, seconds? }` | `{ ok, version }` |
| `timer:state` | S→C | `{ startedAt, duration, running }` | — |
| `presence` | S→C | `{ role, connected: [{ role, judgeNo? }] }` | — |
| `announcement` | S→C | `{ winner, reason, scores }` | — |
| `error` | S→C | `{ code, message, eventId? }` | — |

Rules:

- Every mutation carries a `clientEventId`; the server dedupes by
  `(matchId, role, judgeNo, clientEventId)` for 10 minutes and returns the
  original ack on replay.
- Every match has a monotonically increasing `version`; clients drop out-of-order
  state and re-`sync` if they detect a gap.
- Acks are the only success signal; the client keeps a small outbox and retries
  with the same id on reconnect (at-least-once + idempotency = effectively
  exactly-once).
- Timer state is server-authoritative: `{ startedAt, duration, running }`;
  clients derive the countdown and correct on `timer:state` and `sync`.
- Scores are per-judge rows (already the case), so concurrent judges never
  conflict.

### 5.4 Server-authoritative state machine

Add an explicit match state machine (shared in `shared/domain/match-state.ts`):

```
BELUM_DIMULAI --start--> BERJALAN --finish(announce)--> SELESAI
      ^                      |                            |
      +------- reset --------+                            |
      +---------------- redraw/regenerate ----------------+
```

Illegal transitions return `409` with `code: 'INVALID_TRANSITION'`. This is the
place to settle the legacy inconsistencies (seni publish sets `SELESAI`, tanding
announcement does not — deviations V1/V4) once the jQuery screens are retired.

### 5.5 Data model changes

- `pertandingan` / `pertandingan_seni`: `version INTEGER NOT NULL DEFAULT 0`.
- `match_timer` (new): `pertandingan_id`, `started_at`, `duration_seconds`,
  `running`, `updated_at` (or columns on the match table; a table is cleaner for
  seni + tanding).
- `scoring_event` (new, optional): `id`, `match_id`, `role`, `judge_no`,
  `client_event_id`, `created_at`, `UNIQUE(match_id, role, judge_no,
  client_event_id)` — the durable idempotency guard. If write volume or DB size
  matters, keep the dedupe in memory + the unique index on the score rows.
- `audit_log` (new): `id`, `actor` (role/ip), `action`, `entity`, `entity_id`,
  `payload`, `created_at` — for announcements, draw lock/redraw, generation,
  deletions.

**Delivered 2026-12-11:** `version` on both match tables and `match_timer`
(migration `0002_legal_rocket_racer.sql`, `src/db/live-repos.ts`); migrations are
applied at boot in `src/server.ts`. **Not implemented:** the durable
`scoring_event` table and `audit_log` — the 10-minute in-memory dedupe covers
retries for one process (tracked in `docs/SECURITY.md` / Phase 7).

### 5.6 Rooms, presence, resilience

- Rooms: `match:<id>` (all roles), `match:<id>:dewan`, `match:<id>:juri:<n>`,
  `competition` (schedule/recap refresh).
- Presence: dewan sees which judge tablets are connected; a missing judge is a
  visible operational signal instead of a silent scoring gap.
- Reconnect: client calls `sync`; server returns full state + version; no
  page reload needed (the legacy `refresh` fan-out becomes unnecessary).
- Backpressure: token bucket per socket (suggest 20 mutations/s burst 40);
  violations get `429`-style `error` ack and are counted.
- Graceful shutdown: stop accepting, emit `server:shutdown`, close engine,
  flush DB.

### 5.7 Compatibility plan

1. Build v2 beside v1 on the same server and the same domain services.
2. React screens use `/live` only.
3. v1 handlers keep working, with the v2 services underneath where the
   signature allows; the two cannot share a socket but they share rooms per match
   so a v1 `refresh` still reaches v1 screens.
4. After all live screens are React, delete v1 handlers, dead events, and the
   frozen `socket.io.min.js`; then `/socket.io/` can become v2-only (or stay on
   the same path — decide in Phase 3; the client is ours by then).

**Status 2026-12-11:** steps 1–3 are done (v2 beside v1, all screens on v2, v1
handlers intact). Step 4 is the Phase 7 deletion; until then v1 exists only to
keep the socket parity fixtures green.

### 5.8 Testing

- **Contract tests:** shared zod schema round-trips, malformed payloads rejected
  (`tests/realtime` already has 6 parity scenarios; add a v2 suite).
- **Chaos:** kill the socket mid-outbox, reconnect, assert no duplicate score
  and no lost score (deterministic simulation, not timing-based).
- **Concurrency:** N judges × M events; assert totals (existing 10-way test is
  the seed).
- **Authorization matrix:** each role × each event → allowed/denied.
- **Load:** 50 sockets × 1 match, 20 events/s, p95 ack < 50 ms on the LAN.
- **Timer:** drift test (client-derived countdown vs server state over 10 min).

**Delivered 2026-12-11:** `bun test` 631 pass / 0 fail (49 files);
`bun test tests/realtime/v2-chaos.test.ts` 11 pass / 0 fail — exactly-once after a
lost ack, duplicate concurrent delivery, version-gap recovery, timer
authority/drift, 10 sockets × 10 scores, the real client outbox against the
server, role/token boundaries, and a 1000-event load smoke (p95 ack 89 ms on that
run; correctness asserted, not timing).

### 5.9 Risks

- `@socket.io/bun-engine@0.1.2` is young; pin it, keep the transport abstraction,
  and test the upgrade path each Bun release.
- Dual protocol doubles the surface until Phase 7; keep v1 frozen (no new
  features) and track it in a burn-down list.
- Tablet reconnects on flaky Wi-Fi are the normal case, not the exception; the
  outbox/idempotency design is what makes it safe.

---

## 6. Workstream C — draw, bracket and schedule engine v2

### 6.1 Current behaviour (preserved legacy semantics)

- **Draw** (`src/domain/undian.ts`): Fisher–Yates with `Math.random`
  (`drawUndian` → `shuffleArray`); `draw_count` increments; redraw replaces
  `peserta_undian` atomically; a locked draw is not modified; the seed is **not
  stored**, so a draw cannot be reproduced or audited.
  `createSeededRng` exists (PRNG) but production never passes a seed.
- **Bracket** (`src/domain/bracket.ts`): for 2–19 participants a hand-authored
  `settings.TEMPLATE_BAGAN` is used verbatim (non-standard bye placement, e.g.
  n=15 has a bye at slot 9); for ≥20 a generated standard seeded bracket is used
  (documented deviation). Round 1 = `kualifikasi` with athlete ids, later rounds
  = `eliminasi` with feeder match ids; BYE matches are materialised as
  `SELESAI / Menang BYE`.
- **Generation** (`generateJadwalForTournament`): transactional, sets
  `jadwal_generated` only after commit; `collectBracketUndians` uses the
  `peserta_undian` count.
- **Tanding schedule:** `nomor_partai`/`ronde` are generated; `nomor_gelanggang`
  is assigned manually (`updateGelanggang`), so an operator must distribute
  matches across venues by hand.
- **Seni schedule** (`src/domain/jadwal-seni.ts`): one `pertandingan_seni` per
  draw slot, `nomor_penampil` from the draw number; `nomor_pool` is set by
  `updatePool`/`updatePartaiSeni` — pool distribution is manual.
- **Guards:** `jadwal_generated` / `jadwal_seni_generated` block regeneration;
  redraw after generation is a known legacy hazard (documented).

### 6.2 Problems

1. **Draws are irreproducible.** `Math.random` with no stored seed, no
   `drawn_by`, no timestamp beyond `updated_at`. If a draw is questioned there
   is no way to replay it.
2. **Two bracket algorithms.** Hand-authored templates (2–19) and generated
   brackets (≥20) place byes differently; behaviour changes discontinuously at
   n=20.
3. **No draw state model.** `is_locked` + `jadwal_generated` + `draw_count` are
   three loose flags; the valid combinations are implicit and redraw-after-
   generate is a trap.
4. **Generation is all-or-nothing per tournament** with no preview and no diff;
   a mistake requires deleting generated matches.
5. **Manual venue/pool assignment** is error-prone and does not balance load
   (venue order, rest between matches, pool sizes).
6. **No rule validation:** duplicate athletes, bye count, minimum participants,
   cross-class entries, seni team composition (`anggota_seni`), ganda/regu
   participant rules are only partially checked.
7. **No audit trail** for who drew, locked, generated or reset.

### 6.3 Target model

**Explicit state machine** (per draw, per discipline):

```
DRAFT ──draw──> DRAWN ──lock──> LOCKED ──generate──> SCHEDULED
  ^               |                 |                    |
  +──redraw───────+                 +──unlock (admin)───+
  +──────────────────────── reset (destructive, audited) ┘
```

- `draw` is allowed only in DRAFT (or DRAWN for a re-draw), `lock` only from
  DRAWN, `generate` only from LOCKED, `unlock`/`reset` only by an admin with an
  explicit confirmation and an audit entry.
- `undian` gains `seed`, `rng_version`, `drawn_at`, `drawn_by`, `locked_at`,
  `locked_by`. The seed is generated server-side (`crypto.randomInt`) and stored,
  so the permutation is replayable: `draw(seed, participants)` is a pure
  function.
- Generation reads only locked draws and records `generated_at`, `generated_by`,
  `bracket_version`.

**Unified bracket builder** (`shared/domain/bracket.ts`, pure):

- One algorithm for all n ≥ 2: `slots = nextPow2(n)`, standard seed order,
  byes assigned to the highest seeds, `n < 2` rejected.
- `TEMPLATE_BAGAN` becomes a **compatibility flag** for existing tournaments
  (`bracket_version = 1`) rather than the default. New tournaments use v2.
- Optional third-place match, configurable by tournament rules.
- Validation: every participant exactly once, correct bye count,
  `slots - n` byes, no empty match in round 1 except byes, feeder integrity.

**Schedule generation:**

- Auto-assign `nomor_gelanggang` with a load-balancing rule (round-robin over
  venues, respect `jumlah_gelanggang`), configurable weights, and a preview.
- Seni: auto-distribute `nomor_pool` (balanced pool sizes, one performance per
  athlete per round) with a preview; manual override remains.
- Deterministic given `(draw seed, schedule seed)`; re-generation previews a
  diff and requires confirmation.

**Generation preview endpoint** (`POST /api/v2/…/generate?preview=1`) returns the
planned matches without writing — this is what makes the engine safe to operate.

### 6.4 Testing

- **Property-based** (`fast-check`):
  - every participant appears exactly once in round 1;
  - `#matches = slots - 1` (or `slots` with third place);
  - every non-round-1 match has two valid feeders;
  - byes only for the top seeds and only in round 1;
  - winner propagation turns exactly one participant into the next round;
  - `draw(seed)` is deterministic and `shuffle` is a bijection;
  - generate is idempotent under the state machine (second call is rejected, not
    duplicated);
  - generation never leaves an orphan match.
- **Golden replay:** every draw in the golden fixture is replayed from its seed
  and compared; existing tournaments must keep their current brackets
  (`bracket_version = 1`).
- **Chaos:** forced failure mid-generation (inject a repository error) leaves the
  DB unchanged and the state still LOCKED.
- **Scale:** 64- and 128-participant classes; assert statement budgets.

### 6.5 Migration and compatibility

- Existing tournaments keep `bracket_version = 1` and the existing generated
  rows — no backfill, no data loss.
- New tournaments default to v2; the UI shows which version generated the
  bracket.
- Redraw of a v1 bracket switches it to v2 only with an explicit admin
  confirmation (the schedule is destroyed; audited).
- The importer keeps importing legacy draws with `seed = NULL` and
  `bracket_version = 1`.

### 6.6 Open rules questions (need product/tournament input)

1. Seeding: winner of the previous event as seed 1? Federation ranking?
   Or pure random draw as today?
2. Bye policy: top seeds (standard) vs legacy template placement — accept the
   change for new brackets?
3. Third-place match: supported by the rules? Currently absent.
4. Redraw policy: is redrawing after generation ever allowed, and who may
   authorise it?
5. Seni pool rules: minimum/maximum pool size, number of rounds, rest between
   performances.
6. Venue assignment: does each class stay in one gelanggang, or can rounds move?
7. Ganda/regu composition limits (members, substitutions) and eligibility
   (gender/age/weight) — currently only structural validation.
8. What is the official record for a draw (PDF signed? exported?) that must be
   reproducible?

---

## 7. Workstream D — query layer v2

### 7.1 Current state

- Drizzle ORM over `bun:sqlite`, one synchronous connection, WAL, `foreign_keys=ON`,
  `busy_timeout=5000`.
- `src/db/repos.ts`: 1,949 lines, 124 exports — the data API for every domain
  module.
- `src/db/batch.ts`: batched loaders (`IN (...)` chunked to 400) — the N+1
  elimination from P6a.
- Remaining known hot spots (`docs/PERFORMANCE.md` §6): one recap batch per class
  (74 statements on the 8-class synthetic DB), socket payload path 7–19
  statements/event, `select *` on `pertandingan` dragging `data_*` blobs,
  `getPertandinganAktif` filtering all matches in JS.
- `scripts/verify/perf.ts` enforces statements/request budgets and p95
  (`PERFORMANCE.md` §5) — but only when run manually.

### 7.2 Problems

1. **God module.** 124 exports in one file; every domain imports it; ownership is
   unclear and dead exports accumulate (22 unreferenced today).
2. **No projection discipline.** `select *` on `pertandingan` includes legacy
   text blobs (`data_pertandingan`, `data_peserta`) that no read path uses.
3. **Settings read per call.** `getSettingJson` queries every time; settings
   change rarely and are read on nearly every page.
4. **No query-plan guard.** Indexes were verified manually with
   `EXPLAIN QUERY PLAN`; nothing fails if a future query regresses to a scan.
5. **Transaction boundary is implicit.** `database: Db = appDb()` default
   parameters make it easy to write outside a transaction by accident.
6. **Two DB handles with different rules** (app connection vs the read-only
   tournament middleware connection) — fine, but undocumented invariants.
7. **Import/seed tooling ships in `src/`** (`src/db/import.ts` 976 lines,
   `strictify.ts`, `seed.ts`); it is run at container boot and in tests, but it
   muddies the runtime surface.
8. **No bulk insert strategy for the importer** beyond batches; no `RETURNING`
   convention; no explicit prepared-statement reuse for the hottest reads.

### 7.3 Target design

**Split by aggregate**, keep the public names stable via a re-export shim so
domain modules do not all need touching at once:

```
src/db/
├── queries/
│   ├── tournament.ts   tournament, settings
│   ├── kategori.ts     kelas, kategori_seni
│   ├── peserta.ts      pesilat, officials, anggota_seni, kontingen, jabatan
│   ├── undian.ts       undian, peserta_undian
│   ├── bracket.ts      pertandingan, kualifikasi, eliminasi
│   ├── seni.ts         pertandingan_seni, pesilat_seni
│   ├── scoring.ts      tanding_penilaian, seni_penilaian, match_timer
│   └── repos.ts        re-exports (deprecated, removed in Phase 7)
├── batch.ts            keep; add doc + tests
├── schema.ts           single source; add v2 columns/tables
├── client.ts           connection, pragmas, transaction helper
└── tools/ (moved)      import.ts, seed.ts, strictify.ts
```

**Rules:**

1. **No `select *` in a read path.** Define row types per use case
   (`PertandinganListRow`, `JadwalRow`, `LiveMatchRow`) and project exactly the
   columns needed. Keep `select *` only in the importer.
2. **One query per relation per page.** The `batch.ts` loaders are the pattern;
   every new read path must use or extend them. Add a lint rule/test: no
   repository call inside a loop (see the perf budgets).
3. **Settings cache.** Load `settings` once per process, invalidate on
   `setSetting`/import; a `settings_version` counter is enough.
4. **Query-plan gate.** A test iterates the ~12 hot queries and asserts
   `EXPLAIN QUERY PLAN` uses the expected index (`SEARCH … USING INDEX`), no
   `SCAN`/`USE TEMP B-TREE` where an index is expected.
5. **Explicit transactions.** Replace `database: Db = appDb()` defaults with a
   required `db: Db` in query modules and a `withTransaction()` at the service
   boundary; the only default should be in the HTTP layer. (Mechanical but
   touches every file — do it together with the split.)
6. **Prepared statements for hot reads.** `bun:sqlite` caches nothing by default
   per call; keep a small statement cache for the live-screen reads
   (`getTandingMatchData`), or use Drizzle's prepared query API.
7. **Bulk writes** for importer and generation use `INSERT … VALUES (…),(…)`
   chunks (already partly done) and `RETURNING id`.
8. **Pragma tuning:** `synchronous=NORMAL` (WAL), `wal_autocheckpoint`,
   `cache_size`, `mmap_size` — measure before/after on the synthetic DB; document
   the tradeoff (power loss may lose the last transaction under NORMAL).

### 7.4 Schema changes (additive in Phases 1–4)

| Change | Why | Phase |
|---|---|---|
| `users` (+ `sessions`) populated | auth/RBAC for API and sockets | 1 |
| `audit_log` | destructive actions, draws, announcements | 1 |
| `pertandingan.version`, `pertandingan_seni.version` | optimistic concurrency for realtime | 3 |
| `match_timer` | server-authoritative timer | 3 |
| `scoring_event` (or unique `client_event_id` on score rows) | idempotency | 3 |
| `undian.seed`, `rng_version`, `drawn_by`, `locked_by` | reproducible draws | 5 |
| `pertandingan.bracket_version` (or tournament-level) | v1/v2 bracket coexistence | 5 |
| `settings` cache invalidation metadata | avoid re-reads | 6 |
| `legacy_ref` review; `data_*` blob columns archived/removed from hot tables | remove inert payloads | 6 |

`STRICT` stays mandatory: chain `db:generate` → `strictify.ts`, add a test that
every `CREATE TABLE` in `drizzle/*.sql` ends with `STRICT`.

### 7.5 Acceptance and budgets

- `scripts/verify/perf.ts` runs in CI (in-process, `PERF_SQL_COUNT=1`) on every
  PR with the existing budgets; new endpoints get budgets too.
- Page route p95 regression budget stays 250 ms; target p95 < 100 ms for admin
  pages on the seeded DB.
- Statement budgets: `/rekap-juara` ≤ 14 regardless of class count;
  live-screen `sync` ≤ 8; `input-skor` ack ≤ 6.
- `EXPLAIN QUERY PLAN` snapshot test; failure output shows the plan diff.
- Coverage floor for `src/db/queries/**`: 90 % lines, and every exported query
  must be used or deleted.

### 7.6 Risks

- The mechanical `Db` injection change touches ~everything; do it behind the
  split and rely on the 489 existing tests.
- Removing the `data_*` blobs breaks the importer’s replay path; archive first,
  remove later, after one tournament cycle.
- Prepared statements vs Drizzle: avoid two query styles in one module; either
  all Drizzle or all raw in a query file, documented.

---

## 8. Security and auth (design reference — deferred by decision 2026-12-10)

> Status: **not scheduled.** Auth was removed from Phase 1 on 2026-12-10; the
> core security fixes H1–H5 are deferred with it. This section is kept as the
> reference design for the phase that picks it up (before any deployment beyond
> the tournament LAN). The Phase 1 `/api/v2` endpoint is additive and
> unauthenticated, exactly like the current app.

The new API and realtime layer need an identity model; the legacy app has none
(`users` is empty, no sessions).

### 8.1 Auth model

- Roles: `admin`, `dewan` (operator), `juri`, `timer`, `display`.
- `users` table: `id`, `username`, `password_hash` (Bun.password / argon2id),
  `role`, `is_active`, timestamps. `sessions`: opaque id, user, expiry, IP/UA
  (hashed), revocable.
- HTTP: `Set-Cookie: sid=<opaque>; HttpOnly; SameSite=Lax; Path=/` (+ `Secure`
  when TLS). CSRF: double-submit header (`x-csrf-token`) for mutating API calls;
  keep the existing HMAC cookie until the API exists, then use the session-bound
  token.
- Sockets: handshake with the session cookie or a short-lived, role-scoped room
  token (needed for display devices that should not log in as admin).
- Display/timer devices: room token embedded in the QR/URL or provisioned from
  the dewan screen; revocable.
- Basic Auth (`APP_BASIC_AUTH`) stays as a coarse network gate during the
  transition, fixed for sockets (H3) and healthcheck (H4); it is removed once
  RBAC is live.
- Audit log for: login, tournament delete/seed, draw/lock/redraw, generate/reset,
  match start/finish/announce, score override, export of a draw, user changes.

### 8.2 Hardening carried over

Fix in the deferred hardening pass, before the app is exposed beyond the LAN: H1 (upload traversal), H2 (upload
XSS), H3 (socket auth), H4 (healthcheck), H5 (APP_KEY). Then: `/uploads/*`
served as attachments, magic-byte validation, rate limits on auth/API/socket,
`Secure` cookies under TLS, CSP report-only for the React app (possible now that
we own the markup; the legacy bundles made CSP impractical).

### 8.3 What must not regress

Deviation fixes S1–S3 (file download sandbox, PDF SSRF, open redirect) are
independent of the frontend and must keep their tests. The `chmod`-based Docker
hardening, non-root user and read-only app tree stay.

---

## 9. Verification strategy after the unfreeze

The frozen-UI gate is replaced by a layered gate; every layer runs in CI.

| Layer | Tool | Applies to |
|---|---|---|
| Unit / integration | `bun test` | backend + shared contracts |
| API contract | Vitest/supertest-style against `app.handle()` | `/api/v2` |
| E2E functional | Playwright against a real server | every migrated screen, one flow per feature |
| Visual regression | Playwright screenshots (3 viewports) | phase-2 screens vs legacy baselines; 0 px |
| Realtime | contract + chaos + load suites | v2 protocol |
| Draw engine | `fast-check` properties + golden replays | bracket/schedule |
| DB | importer parity + query-plan + perf budgets | queries |
| Security | traversal/upload/CSRF/socket-auth tests | every phase |
| Legacy parity | existing `scripts/verify.sh` | **unmigrated routes only** |

The legacy harness (`legacy/harness/`, Docker) remains the source of
truth for any screen that is not yet React. Keep it runnable locally; it does not
need to run in CI (slow), but the parity suite should run nightly while
migration is in progress.

**Definition of done for "legacy retired":** no Edge templates, no `public/js/*`
bundle, no v1 socket handlers, no `legacy/` import in `src/`, the oracle suite
deleted, and the new gates green.

---

## 10. Roadmap and sequencing

### Phase 0 — Hardening (deferred; folded into Phase 1 security work)

CI, lint/format, dependency audit, strictify chain, Edge render cache, doc drift
and dead-code removal are **deferred** — this is a LAN-local application, so
tooling can follow the functional work. The five verified security defects
(H1–H5) are **not** deferred: they are part of Phase 1, because auth touches
uploads, sockets and the gate itself. The deferred items stay tracked in §3.2
and are picked up in Phase 6.

### Phase 1 — API seam, shared contracts and the SPA pilot (3–4 weeks)

Auth is **not** in this phase (deferred by decision 2026-12-10; the design in §8
stays as the reference for when it is picked up).

- API error envelope; `/api/v2` scaffold; one screen endpoint (tournament list
  — chosen over rekap-medali because that seed data intentionally 500s, see
  `src/domain/rekap.ts`).
- `shared/` contracts: zod schemas, API DTOs, realtime v2 event contracts
  (types only, no server yet). No role/auth schemas yet.
- SPA shell served on a pilot route (`/app/*`), TanStack Router/Query, one
  read-only screen (tournament list) end-to-end. *(Implemented 2026-12-10.)*
- Handler shared helpers; generated handler-name union; "all handlers registered"
  test; fail-fast handler loading in production (H9–H12).
- `db:generate` → strictify chain + STRICT test (no schema change in this phase,
  but the chain must be in place before Phase 5 adds columns).

**Exit:** the pilot React screen is served from the same Bun process and passes
E2E; `bun test` + typecheck green; legacy pages unchanged (parity gate still
green for every unmigrated route).

### Phase 2 — React admin (6–8 weeks)

**Status 2026-12-11 — done, ahead of the plan.** The whole UI is React
(`docs/REACT_FULL_MIGRATION.md`): all 34 pages (23 admin + 11 live) are SPA
screens at the legacy URLs, `/api/v2/screens/*` serves every read, writes still
use the legacy POST routes, and the Edge renderer, jQuery/DataTables and the
per-area `REACT_PAGES` cutover were removed. `REACT_PAGES` remains only as a
development kill switch. Open items from this phase: the 501 seni medal recap
(feature, not port), state-changing GETs still used for draw lock (S4), and the
deferred upload hardening (H1/H2).

- Tournament → Kategori → Peserta → Undian (bracket UI) → Jadwal → Rekap.
- Each area: API endpoint(s), React screen, E2E, screenshot comparison, legacy
  route retired behind the flag.
- Remove the state-changing-GET constraint where the UI is migrated (POST +
  CSRF), keeping GET routes for compatibility until Phase 7.
- Upload component rebuilt on the fixed upload pipeline (H1/H2).

**Exit:** an operator can run a whole tournament on the new admin UI; all admin
screens 0-pixel vs legacy baseline.

### Phase 3 — Live screens + realtime v2 (6–8 weeks)

**Status 2026-12-11 — done.** The live screens were already React; this phase
delivered realtime v2 (§5, [`REALTIME_V2.md`](REALTIME_V2.md)): the typed,
ack'd, versioned `/live` protocol, server-authoritative timer, idempotent
scoring with replay, presence, capability tokens, and the React client core
(outbox + reducer + token cache). All five tanding screens and every seni
discipline/admin screen run on v2; v1 handlers remain only for the parity
fixtures. Verification: `bun test` 631 pass / 0 fail, chaos suite 11/11, typecheck
and `web:build` green.

Remaining follow-ups (tracked in `docs/REALTIME_V2.md` §10): delete v1 handlers
(Phase 7), durable idempotency, real auth/RBAC, and peer fan-out for the legacy
HTTP `mulai-pertandingan` venue reset.

- Realtime v2 server (namespaces, handshake auth, acks, versions, idempotency,
  timer state, presence) beside v1.
- Tanding: display → juri → dewan → timer → admin screen.
- Seni: tunggal/regu/ganda screens against the same v2 core.
- Chaos + load tests; dual-protocol window monitored.

**Exit:** a full tanding and seni match can be run entirely on React screens with
no lost/duplicate scores and a server-authoritative timer. **Met 2026-12-11.**

### Phase 4 — Print, PDF and exports (2–3 weeks)

- Print routes server-rendered; PDF pipeline points at them; byte/layout
  comparison.
- XLSX/DOCX unchanged; UI for exports in React.

**Exit:** PDF export of every screen works and matches the legacy layout.

### Phase 5 — Draw engine v2 (4–6 weeks, parallel from Phase 1)

- State machine, seeded draws, unified bracket, auto venue/pool assignment,
  preview + diff, audit, property tests.
- Golden replay of all existing draws; v1 brackets untouched.

**Exit:** new tournaments generate v2 brackets; rules validated by property
tests; existing tournaments unaffected.

### Phase 6 — Query layer v2 (4–6 weeks, parallel from Phase 2)

- Split repos, explicit transactions, projections, settings cache, query-plan
  gate, perf budgets in CI, schema additions from §7.4.
- Archive/remove inert `data_*` blobs after one tournament cycle.
- Move importer/seed tooling to `tools/`.

**Exit:** all budgets green; no `select *` in read paths; dead exports gone.

### Phase 7 — Retirement (1–2 weeks)

- Delete Edge templates, legacy assets, v1 socket handlers, `legacy/` app, the
  oracle harness and the parity suite.
- Re-baseline screenshots on the React app only.
- Update all docs; this plan becomes `docs/ARCHITECTURE.md`.

---

## 11. Risk register

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R1 | React migration stalls halfway, two UIs to maintain | medium | high | per-area flags, strict phase exits, no redesign in scope |
| R2 | Live-screen cutover during a real tournament | medium | **critical** | freeze cutovers around events; dual serving; one-release rollback |
| R3 | Upload/realtime security regressions while moving | medium | high | Phase 1 fixes + regression tests |
| R4 | Realtime v2 destabilises scoring | medium | **critical** | v2 beside v1, shared services, chaos tests, server-authoritative state |
| R5 | Draw v2 changes brackets for existing tournaments | low | high | versioned brackets, golden replay, v1 untouched |
| R6 | DB refactor touches everything and causes subtle regressions | high | medium | split first, mechanical changes, 489-test safety net, perf/plan gates |
| R7 | `@socket.io/bun-engine` / Bun incompatibility | low | high | transport abstraction, pinned versions, upgrade tests |
| R8 | Tablets on old browsers cannot run React | medium | high | decide browser floor in Phase 1; device testing early |
| R9 | Print/PDF output differs | medium | medium | dedicated print routes, diff before/after |
| R10 | Team underestimates admin reimplementation (no source) | high | medium | oracle record/replay before cutover; per-screen estimation after Phase 1 |

---

## 12. Decisions

### 12.1 Decided (2026-12-10)

1. **Visual fidelity:** parity first, no redesign during migration.
2. **Phase 0:** deferred. This is a LAN-local application; CI/lint/tooling can
   land later. The five security fixes stay on the hardening checklist until the
   app is exposed beyond the LAN.
3. **Auth:** deferred for now (2026-12-10). The API introduced in Phase 1 is
   additive and unauthenticated, like the current app. The design in §8 is kept
   as the reference for a later phase.
4. **Offline behaviour:** deferred until after the React/realtime rearchitecture.
   Phase 3 delivers at-least-once event delivery with idempotency and reconnect
   sync; a true offline queue is a follow-up.
5. **Draw rules:** the bye templates are codified explicitly in
   [`docs/BYE_TEMPLATES.md`](BYE_TEMPLATES.md). Hand-authored templates cover
   n = 2–19; generated brackets cover 20–50; **50 is the enforced maximum**
   (the XLSX export template's `D_2..D_50` sheets). Seeding policy for v2
   remains open.
6. **Realtime protocol:** v1 stays frozen until every live screen is React; v2
   runs beside it on the same domain services. **Status 2026-12-11:** v2 is
   delivered and every live screen is on it; v1 is retained only for the parity
   suite and is removed in Phase 7. The tokens v2 mints are capabilities, not
   authentication — decision 3 above still stands.

### 12.2 Still open (needed before the phase that depends on them)

1. **Auth roles:** proposal is `admin`, `dewan` (operator), `juri`, `timer`,
   `display`; display/timer devices get short-lived room tokens instead of
   logins. Confirm before Phase 1 auth lands.
2. **Browser floor:** oldest tablet/browser in the arena (Phase 1 web shell).
3. **Draw seeding:** random draw as today, federation ranking, or previous
   winner as seed 1? (Phase 5.)
4. **Third-place match:** required by the rules? (Phase 5.)
5. **Venue/pool assignment:** full automation with preview, or operator control?
   (Phase 5.)
6. **Data retention:** exports, audit log, old tournaments (Phase 6).
7. **Deployment:** single Bun process + SQLite is assumed for the whole plan;
   raise now if multi-instance is expected within a year (Phase 3/6).
8. **Signed draw records:** do federations need a reproducible, signed draw
   PDF? (Phase 4/5.)
9. **Timeline:** upcoming events that force cutover freezes.

---

## 13. Definition of done (overall)

- All four workstreams' phase exits met.
- No legacy Edge template, jQuery bundle or v1 socket event in production paths.
- Auth/RBAC enforced on HTTP, API and sockets; audit log written for destructive
  actions.
- Draws reproducible from stored seeds; brackets/schedules validated by property
  tests; existing tournaments migrated without changing their results.
- Query layer: no `select *` on hot paths, settings cached, query-plan and
  perf-budget gates in CI.
- CI green (unit, API contract, E2E, visual, realtime chaos, draw properties,
  perf) on every PR; nightly oracle parity until Phase 7.
- Operator documentation updated: setup, auth, draw workflow, realtime
  troubleshooting, backup/restore.

---

## 14. Appendix — useful entry points

| Topic | File |
|---|---|
| Route table | `src/routes/manifest.ts` |
| Edge rendering | `src/views/index.ts` |
| HTTP pipeline / gates | `src/app.ts`, `src/http/*` |
| Realtime v1 | `src/realtime/{index,handlers,contract}.ts` |
| Live-screen jQuery source | `public/pertandingan/assets/js/modul/*.js` |
| Admin jQuery init | `public/js/digisilat-admin.js` |
| Draw + bracket | `src/domain/undian.ts`, `src/domain/bracket.ts` |
| Schedules | `src/domain/jadwal-tanding.ts`, `src/domain/jadwal-seni.ts` |
| Score payload composers | `src/domain/payloads/{tanding,seni}.ts` |
| Data layer | `src/db/{client,schema,repos,batch}.ts` |
| Performance gate | `scripts/verify/perf.ts`, `docs/PERFORMANCE.md` |
| Security backlog | `docs/SECURITY.md` |
| Accepted deviations | `docs/DEVIATIONS.md` |
| Legacy reference | `legacy/`, `legacy/fixtures/`, `legacy/harness/` |
