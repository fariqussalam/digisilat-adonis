# Full React migration — no Edge, no jQuery

Status: **in progress** (started 2026-12-11). Supersedes the per-page Phase 2
cutover in `docs/EVOLUTION_PLAN.md`.

## Goal

The Bun server keeps the domain, SQLite, exports and Socket.IO. **Every page is
a React screen** served by the SPA. At the end:

- no `edge.js` dependency, no `src/views/`, no `resources/views/*.edge`;
- no jQuery, DataTables, Select2, SweetAlert/vex/bootbox/bracket/underscore/
  mustache in the client;
- the visual language stays: `/css/app.css`, `digisilat-admin.css`, the
  Bootstrap/AdminKit classes, the live-screen CSS, fonts and images;
- tabular pages use **react-data-table-component** instead of DataTables;
- the frozen URLs stay the same (`/tournament`, `/tanding/gelanggang/1/juri`, …);
- downloads/prints (`/file/download`, `/pertandingan/cetak-*`, `export-pdf`)
  stay server-side; they never rendered Edge pages.

## Decisions

1. **Reads go through `/api/v2/screens/*`.** Each screen has a thin loader that
   calls the existing domain modules (the same functions the handlers use) and
   returns a zod-validated DTO. Nothing in React reads Edge HTML.
2. **Writes keep the existing POST routes.** React submits `FormData` (native
   form shape) with the `_csrf` token to the same handler the legacy form used,
   then follows the 302 or consumes the JSON answer. This preserves the
   transactional handlers and the parity contract; only the UI layer changes.
   Mutation endpoints that already answer JSON (`/undian/undi`, `/kategori/save`
   via AJAX, live socket events) keep their shapes.
3. **One SPA, one shell.** `web/index.html` loads the admin CSS, the live-screen
   CSS and Font Awesome. Live screens use their own layout component
   (`PertandinganLayout`), not `AdminLayout`.
4. **Routing keeps legacy URLs.** TanStack Router routes are the legacy paths
   (`/tournament/edit/$id`, `/tanding/gelanggang/$nomor/$halaman`, …). The
   server serves the SPA shell for page GETs; `/api`, `/socket.io`, static files
   and the server-only GETs keep their own paths.
5. **Ownership is per area with patterns.** `REACT_AREA_PATHS` gains pattern
   entries (exact, `/prefix/*`, `/:param`) plus a final `all` mode. Each area is
   a kill switch (`REACT_PAGES=tournament,peserta`). The parity gate runs with
   React disabled until cleanup.
6. **Data tables.** `react-data-table-component@8` (React 19 compatible, no
   styled-components) behind a shared `DataTable` wrapper that paints the
   Bootstrap/legacy look with CSS variables and keeps the legacy column order,
   labels and actions. Search/sort/pagination replace the DataTables widget.
7. **No visual redesign.** Markup is ported 1:1 except where a jQuery widget
   must be replaced (table widget, modal confirms, select2 → native select,
   jquery.bracket → React bracket, live-screen timers/scoreboards).

## Page inventory

`view` = the Edge template being replaced. `DT` = uses DataTables today.
Complexity: S (form/list), M (multi-table or AJAX), L (live screen/bracket).

### Admin area

| # | URL | Handler | view | DT | Notes |
|---|---|---|---|---|---|
| 1 | `/` | `view:index` | `index` | – | welcome card |
| 2 | `/tournament` | Tournament.index | `tournament/index` | DT | **done** (RDT pending) |
| 3 | `/tournament/create` | Tournament.create | `tournament/create` | – | logo upload, redirect |
| 4 | `/tournament/edit/:id` | Tournament.edit | `tournament/edit` | – | logo replace/remove |
| 5 | `/kategori` | Kategori.index | `kategori/index` | DT×2 | kontingen + kelas, Ajax CRUD |
| 6 | `/kategori-seni/create` | Kategori.createSeni | `kategori/create_seni` | – | form |
| 7 | `/kategori-seni/edit/:id` | Kategori.editSeni | `kategori/edit_seni` | – | form |
| 8 | `/peserta/tanding` | Peserta.tanding | `peserta/tanding` | DT | |
| 9 | `/peserta/seni` | Peserta.seni | `peserta/seni` | DT | |
| 10 | `/peserta/official` | Peserta.official | `peserta/official` | DT | |
| 11 | `/peserta/create/:type` | Peserta.create | `peserta/create` | – | 3 variants |
| 12 | `/peserta/edit/:type/:id` | Peserta.edit | `peserta/edit` | – | 3 variants |
| 13 | `/peserta/create-group/:type` | Peserta.createGroup | `peserta/create-group-tanding` / `create-group-seni` | – | dynamic rows |
| 14 | `/peserta/create-group-seni` | Peserta.createSeniGroup | `peserta/create-group-seni` | – | member rows |
| 15 | `/undian/tanding` | Undian.tanding | `undian/tanding` | DT | draw animation |
| 16 | `/undian/seni` | Undian.seni | `undian/seni` | DT | draw animation |
| 17 | `/undian/bagan` | Undian.bagan | `undian/bagan` | – | jQuery bracket |
| 18 | `/pertandingan/jadwal/tanding` | JadwalTanding.jadwalTanding | `jadwal/tanding` | DT×2 | drag/sort controls |
| 19 | `/pertandingan/jadwal/seni` | JadwalSeni.jadwalSeni | `jadwal/seni` | DT×2 | pool controls |
| 20 | `/pertandingan/rekap-juara` | JadwalTanding.rekapJuara | `rekap/rekap-juara` | – | static summary |
| 21 | `/pertandingan/rekap-medali` | JadwalTanding.rekapMedali | `rekap/rekap-medali` | – | static summary |
| 22 | `/pertandingan/rekap-medali-seni` | JadwalTanding.rekapSeni | `rekap/rekap-medali` | – | seni variant |
| 23 | `/pertandingan/lihat-jadwal/pool/:nomor_pool` | JadwalSeni.lihatJadwal | `seni/jadwal` | – | read-only schedule |

### Live screens

| # | URL | Handler | view | Notes |
|---|---|---|---|---|
| 24 | `/tanding/gelanggang/:n` | Tanding.gelanggang | `tanding/admin` | match table + start |
| 25 | `/tanding/gelanggang/:n/dewan` | Tanding.halaman | `tanding/dewan` | round result + PDF |
| 26 | `/tanding/gelanggang/:n/display` | Tanding.halaman | `tanding/display` | scoreboard |
| 27 | `/tanding/gelanggang/:n/juri` | Tanding.halaman | `tanding/juri` | 5 score pads |
| 28 | `/tanding/gelanggang/:n/timer` | Tanding.halaman | `tanding/timer` | clock, socket |
| 29 | `/seni/pool/:n` | Seni.pool | `seni/admin` | match table + start |
| 30–33 | `/seni/pool/:n/(dewan\|display\|juri\|timer)` | Seni.halaman | `seni/{tunggal,ganda,regu}/*` | 4 pages × 3 types, one shared screen per role |
| 34 | `/seni/jadwal` | — | `seni/jadwal` | same view as #23 |

Server-only GETs (not pages, keep as-is): `/file/download`,
`/pertandingan/cetak-jadwal*`, `/pertandingan/export-pdf`,
`/pertandingan/lihat-jadwal` renders a page (React), `/pertandingan/get-nilai`,
`/pertandingan/bracket-info`, `/tanding/pengumuman-pemenang*` (JSON/partials).

## jQuery inventory to remove

| Asset | Used for | Replacement |
|---|---|---|
| `jquery-3.5.1.min.js`, `jquery.min.js` | all admin/live behaviour | React |
| `js/datatables.js`, `jquery.dataTables`, `dataTables.bootstrap4` | 12 tables | `DataTable` (RDT) |
| `select2.min.js` | `js-select2` selects | native `<select>` styled by CSS |
| `vex.combined.min.js`, `bootbox`, `sweetalert*` | confirms/modals | React dialog + native `confirm` |
| `jquery.bracket.min.js`, `underscore`, `mustache` | bracket + client templates | React bracket + JSX |
| `pertandingan/assets/js/**` + `common/*.js` | live screens | React hooks + `socket.io-client` |
| `html2canvas`, `jspdf` | display snapshot/PDF | keep server PDF; optional client print |

CSS to keep: `public/css/app.css`, `public/css/digisilat-admin.css`,
`public/pertandingan/assets/css/*`, `public/pertandingan/lib/bootstrap.min.css`,
`public/pertandingan/dist/css/custom.css`, fonts, images, `public/uploads`.

## Workstreams and write scopes

Foundation (lead, must land first):

- `web/package.json`, `web/bun.lock` — add `react-data-table-component`,
  `socket.io-client`.
- `web/src/components/DataTable.tsx` — shared table wrapper + theme.
- `web/src/lib/mutations.ts` — CSRF + FormData POST helper.
- `web/src/router.tsx` — every route (imports screens), no area edits needed.
- `web/src/routes/*.tsx` — route definitions per area (foundation stubs).
- `src/api/index.ts` → route modules in `src/api/routes/` (one file per area).
- `src/http/react-manifest.ts` — pattern ownership + `all` mode.
- `web/src/layout/PertandinganLayout.tsx`, shared `Modal`, `Alert`.

Then parallel:

| Agent | Owns | Pages |
|---|---|---|
| `pages-admin` | `web/src/screens/tournament/**`, `screens/kategori/**`, `src/api/screens/tournament.ts`, `kategori.ts` | 2–7 |
| `pages-peserta` | `web/src/screens/peserta/**`, `src/api/screens/peserta.ts` | 8–14 |
| `pages-draw` | `web/src/screens/undian/**`, `src/api/screens/undian.ts` | 15–17 |
| `pages-jadwal` | `web/src/screens/jadwal/**`, `screens/rekap/**`, `src/api/screens/jadwal.ts` | 18–23 |
| `live-tanding` | `web/src/screens/live/tanding/**`, `src/api/screens/live-tanding.ts` | 24–28 |
| `live-seni` | `web/src/screens/live/seni/**`, `src/api/screens/live-seni.ts` | 29–34 |
| lead | foundation, integration, cleanup, gates | 1, 23, removal |

Agents never edit `web/src/router.tsx`, `src/api/index.ts`, or shared
components; foundation creates route/stub files up front so each agent replaces
only its own screen files.

## Phases

1. **F — foundation**: deps, DataTable, router + stubs, ownership patterns,
   API route modules, mutation helper, one reference page fully cut over
   (`/tournament` on RDT, `/tournament/create|edit`).
2. **A — admin CRUD**: tournament, kategori, peserta (agents above).
3. **D — draw/schedule/rekap**: undian, bagan, jadwal, rekap.
4. **L — live screens**: tanding then seni; socket client hooks, timer/score
   components, bracket/print actions.
5. **C — cleanup**: enable all pages by default; delete `resources/views`,
   `src/views`, `edge.js`, `public/js` jQuery bundles and `public/lib` JS;
   remove `view:*` routes and now-dead GET handlers; update Docker
   (no `resources/views`), tests (drop Edge parity, add route/API tests),
   README/architecture docs, and the parity gate.
6. **V — verification**: `bun test`, `bun run typecheck`, `bun run web:build`,
   Docker build + boot, route probe matrix (every page + API + static), and a
   grep gate: no `edge.js`, no `jquery`, no `.edge` under `src`/`resources`.

## Exit criteria

- `git grep -n "edge.js\|resources/views\|jquery" src web public scripts Dockerfile` → only historical docs/removal notes.
- 73 legacy routes still answer (GET pages = SPA shell, POST = handlers,
  downloads = files), or the ones superseded by JSON are explicitly retired.
- Every page in the inventory renders from React with the legacy CSS classes.
- `DataTable` used on every formerly-DataTables table.
- All gates green; Docker image boots with the SPA and no Edge imports.
