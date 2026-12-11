# Full React migration — no Edge, no jQuery

Status: **complete** (2026-12-11). Supersedes the per-page Phase 2 cutover in
`docs/EVOLUTION_PLAN.md`.

## Outcome

The Bun server keeps the domain, SQLite, exports and Socket.IO. **Every page is a
React screen** served by the SPA, and the legacy renderer is gone:

- no `edge.js` dependency, no `src/views/`, no `resources/views/*.edge` (46
  templates deleted);
- no jQuery, DataTables, select2, SweetAlert/vex/bootbox/bracket/underscore/
  mustache/odometer, and no legacy live-screen JS (`public/js/**`,
  `public/lib/**` JS+CSS, `public/pertandingan` module/helper/vendor scripts);
- the visual language stayed: `/css/app.css`, `digisilat-admin.css`, the
  Bootstrap/AdminKit classes, the live-screen Bootstrap 3 CSS, fonts and images;
- tabular pages use **react-data-table-component** instead of DataTables;
- the frozen URLs stayed the same (`/tournament`, `/tanding/gelanggang/1/juri`, …);
- downloads/prints (`/file/download`, `/pertandingan/cetak-*`, `export-pdf`)
  stayed server-side and were not touched.

Final numbers (2026-12-11, `rewrite` branch):

| Metric | Value |
|---|---|
| Page URLs ported | **34/34** (23 admin + 11 live) |
| React route patterns owning page GETs | **27** (`REACT_PAGES` unset = all) |
| Manifest routes still mounted server-side | **46** of 73 — 29 POST + 17 server-only GETs |
| `bun test` | **511 pass / 0 fail** (41 files, 5 188 assertions) |
| Edge templates removed | **46** |
| Client files deleted | **110** files / **5 401 283 B (5.15 MB)** — `public/js` 7, `public/lib` 52, `public/pertandingan` 51 |
| Client JS left under `public/` | **0** (only CSS/fonts/images + `template-bagan.json`) |

Kept on purpose: `public/css/*`, `public/fonts`, `public/img`,
`public/template-bagan.json`, `public/uploads`, `public/pertandingan/assets/css/*`,
`public/pertandingan/bootstrap/{css,fonts}`, `public/pertandingan/lib/*.css`,
the Bootstrap 3/theme/font-awesome/ionicons CSS, logos and favicon.

## Decisions

1. **Reads go through `/api/v2/screens/*`.** Each screen has a thin loader under
   `src/api/screens/` that calls the existing domain modules (the same functions
   the handlers use) and returns a zod-validated DTO. Nothing in React reads Edge
   HTML.
2. **Writes keep the existing POST routes.** React submits a native-form `POST`
   with the `_csrf` token to the same handler the legacy form used. Create/update/
   delete flows use a real form navigation (`submitLegacyForm`) so the handler's
   `302` is followed by the browser; multipart uploads follow the redirect in
   `fetch` and then `window.location.assign(response.url)`. AJAX endpoints
   (`/undian/undi`, `/kategori/save`, schedule updates, live events) keep their
   JSON shapes.
3. **One SPA, one shell.** `web/index.html` is only the mount point; each layout
   component (`AdminLayout`, `LiveAdminLayout`, `PertandinganLayout`) renders the
   legacy stylesheet links with `precedence`, so live screens keep Bootstrap 3 +
   `application.css` and admin screens keep `app.css`.
4. **Routing keeps legacy URLs.** TanStack Router routes are the legacy paths
   (`/tournament/edit/$id`, `/tanding/gelanggang/$nomor/$halaman`, …). The server
   serves the SPA shell for page GETs; `/api`, `/socket.io`, static files and the
   server-only GETs keep their own paths.
5. **Ownership defaults to all.** `REACT_PAGES` unset means every page pattern in
   `src/http/react-manifest.ts` is served by the SPA; an explicit empty value is
   the kill switch for the SPA branch (there is no Edge fallback, so page URLs
   then 404). Per-area keys (`REACT_PAGES=tournament`) remain for debugging.
6. **Data tables.** `react-data-table-component@8` behind a shared `DataTable`
   wrapper that paints the Bootstrap/legacy look with CSS variables and keeps the
   legacy column order, labels and actions. Search/sort/pagination replace the
   DataTables widget.
7. **No visual redesign.** Markup is ported 1:1 except where a jQuery widget was
   replaced (table widget, modal confirms, select2 → native select,
   jquery.bracket → React bracket, live-screen timers/scoreboards).
8. **`public/` is static-only.** The bracket gallery fetches
   `/template-bagan.json`; the React bundle ships all JavaScript.

## Page inventory

All rows below are ported and served by React. `former view` is shown only to map
the deleted Edge template; the screen is the live implementation.

### Admin area

| # | URL | React screen | former view |
|---|---|---|---|
| 1 | `/` | `screens/Home.tsx` | `index` |
| 2 | `/tournament` | `screens/tournament/TournamentList.tsx` | `tournament/index` |
| 3 | `/tournament/create` | `screens/tournament/TournamentCreate.tsx` | `tournament/create` |
| 4 | `/tournament/edit/:id` | `screens/tournament/TournamentEdit.tsx` | `tournament/edit` |
| 5 | `/kategori` | `screens/kategori/KategoriList.tsx` | `kategori/index` |
| 6 | `/kategori-seni/create` | `screens/kategori/KategoriSeniCreate.tsx` | `kategori/create_seni` |
| 7 | `/kategori-seni/edit/:id` | `screens/kategori/KategoriSeniEdit.tsx` | `kategori/edit_seni` |
| 8 | `/peserta/tanding` | `screens/peserta/PesertaTanding.tsx` | `peserta/tanding` |
| 9 | `/peserta/seni` | `screens/peserta/PesertaSeni.tsx` | `peserta/seni` |
| 10 | `/peserta/official` | `screens/peserta/PesertaOfficial.tsx` | `peserta/official` |
| 11 | `/peserta/create/:type` | `screens/peserta/PesertaForm.tsx` | `peserta/create` |
| 12 | `/peserta/edit/:type/:id` | `screens/peserta/PesertaForm.tsx` | `peserta/edit` |
| 13 | `/peserta/create-group/:type` | `screens/peserta/PesertaGroupForm.tsx` | `peserta/create-group-tanding` / `create-group-seni` |
| 14 | `/peserta/create-group-seni` | `screens/peserta/PesertaGroupForm.tsx` | `peserta/create-group-seni` |
| 15 | `/undian/tanding` | `screens/undian/UndianTanding.tsx` | `undian/tanding` |
| 16 | `/undian/seni` | `screens/undian/UndianSeni.tsx` | `undian/seni` |
| 17 | `/undian/bagan` | `screens/undian/UndianBagan.tsx` | `undian/bagan` |
| 18 | `/pertandingan/jadwal/tanding` | `screens/jadwal/JadwalTanding.tsx` | `jadwal/tanding` |
| 19 | `/pertandingan/jadwal/seni` | `screens/jadwal/JadwalSeni.tsx` | `jadwal/seni` |
| 20 | `/pertandingan/rekap-juara` | `screens/rekap/RekapJuara.tsx` | `rekap/rekap-juara` |
| 21 | `/pertandingan/rekap-medali` | `screens/rekap/RekapMedali.tsx` | `rekap/rekap-medali` |
| 22 | `/pertandingan/rekap-medali-seni` | `screens/rekap/RekapMedali.tsx` (seni branch, 501 notice) | `rekap/rekap-medali` |
| 23 | `/pertandingan/lihat-jadwal/pool/:nomor_pool` | `screens/live/seni/SeniJadwal.tsx` | `seni/jadwal` |

### Live screens

| # | URL | React screen | former view |
|---|---|---|---|
| 24 | `/tanding/gelanggang/:n` | `screens/live/tanding/TandingAdmin.tsx` | `tanding/admin` |
| 25 | `/tanding/gelanggang/:n/dewan` | `screens/live/tanding/TandingDewan.tsx` | `tanding/dewan` |
| 26 | `/tanding/gelanggang/:n/display` | `screens/live/tanding/TandingDisplay.tsx` | `tanding/display` |
| 27 | `/tanding/gelanggang/:n/juri` | `screens/live/tanding/TandingJuri.tsx` | `tanding/juri` |
| 28 | `/tanding/gelanggang/:n/timer` | `screens/live/tanding/TandingTimer.tsx` | `tanding/timer` |
| 29 | `/seni/pool/:n` | `screens/live/seni/SeniAdmin.tsx` | `seni/admin` |
| 30–33 | `/seni/pool/:n/(dewan\|display\|juri\|timer)` | `screens/live/seni/Seni{Dewan,Display,Juri,Timer}.tsx` (+ `*Tunggal`/`*Ganda`/`*Regu`) | `seni/{tunggal,ganda,regu}/*` |
| 34 | `/seni/jadwal` | `screens/live/seni/SeniJadwal.tsx` | `seni/jadwal` |

Server-only GETs (never pages, still server routes): `/file/download`,
`/pertandingan/cetak-jadwal*`, `/pertandingan/export-pdf`,
`/pertandingan/get-nilai`, `/pertandingan/bracket-info`, `/undian/lock`,
`/tournament/seed/:id`, `/tournament/delete-data`, the generate/reset GETs and
`/tanding/pengumuman-pemenang*` (JSON).

## Deliberate deviations and fixes

These are the differences a reviewer will notice against the Edge app. Each is
intentional and covered by the screens/tests.

1. **POST redirects are followed by full navigations.** The legacy Edge page let
   the browser navigate after a form POST; React does the same by submitting a
   real hidden form (`submitLegacyForm`) or by following a multipart redirect and
   assigning `window.location`. No `fetch`-and-ignore of a redirect.
2. **`/pertandingan/rekap-medali-seni` shows the documented 501.** The legacy
   route rendered a view that never existed and always 500'd; the React screen
   calls the 501 endpoint and renders an explicit "belum tersedia" alert instead
   of inventing a medal ranking.
3. **No-active-tournament is handled client-side.** The server loaders answer 404
   when there is no active tournament; React screens either render the
   `Belum ada turnamen aktif` notice with a `/tournament` link or redirect the
   list screen to `/tournament`, instead of the Edge handler's 302 during HTML
   rendering.
4. **select2 → native `<select>`** (styled by the kept CSS). `js-auto-submit`
   becomes `requestSubmit()` on change; no widget JS.
5. **DataTables → `react-data-table-component`.** The wrapper keeps the legacy
   `.datatables-*` wrapper classes, column order/labels and per-row actions, but
   search/sort/paging run in React — there is no `$.fn.DataTable`.
6. **jquery.bracket → React bracket.** The draw gallery fetches
   `/template-bagan.json` and renders SVG/DOM itself.
7. **vex/bootbox/sweetalert → native `confirm` + React dialogs.**
   `UndianDrawDialog` and `PengumumanPemenangModal` are React components; simple
   destructive confirmations use `window.confirm`.
8. **Live timers are React hooks.** `easytimer` is replaced by
   `web/src/lib/live/timer.ts` / `screens/live/seni/hooks.ts`; the wire contract
   (`timer-command`, intervalless `kontrol-ronde` broadcasts) is unchanged.
9. **Socket.IO client is bundled.** The frozen `public/pertandingan/socket.io.min.js`
   (v4.1.2) is gone; screens use `socket.io-client@4.8.4` with the same events,
   rooms (`${type}-${pertandinganId}`) and payloads, so the 4.8 server is wire-
   compatible with the 4.1.2 client contract the fixtures describe.
10. **CSRF comes from `GET /api/v2/csrf`.** The token + signed `csrf-secret`
    cookie are fetched by the SPA instead of being rendered into the Edge layout;
    the POST body field (`_csrf`) and the `x-csrf-token` header are unchanged, so
    the server-side double-submit check still applies.
11. **HTML is not byte-identical any more.** React normalises markup (attribute
    quoting, boolean attributes, whitespace, key order), so the HTTP-HTML and
    screenshot parity suites were removed; behaviour/API/DB parity remains.
12. **Server-rendered prints stay as-is.** `/pertandingan/cetak-*` and
    `export-pdf` still return server HTML/PDF; only the page GETs moved.

## Phases (all complete)

1. **F — foundation** ✅ deps (`react-data-table-component`, `socket.io-client`),
   `DataTable`, `router.tsx` + per-area route stubs, ownership patterns, API route
   modules, mutation helpers, first fully cut-over pages.
2. **A — admin CRUD** ✅ tournament, kategori, peserta (screens 2–14).
3. **D — draw/schedule/rekap** ✅ undian, bagan, jadwal, rekap (15–23).
4. **L — live screens** ✅ tanding then seni: socket hooks, timer/score
   components, bracket/print actions (24–34).
5. **C — cleanup** ✅ all pages owned by default; `resources/views`, `src/views`,
   `edge.js`, page GET handlers/`view:*` routes removed; `public/js/**` and
   `public/lib/**` deleted; leftover live-screen JS/vendor bundles deleted; Docker,
   tests, README/architecture docs and the parity gate updated.
6. **V — verification** ✅ `bun test` 511 pass / 0 fail, `bun run typecheck`,
   `bun run web:build`, Docker build + smoke route probe, and a grep gate with no
   runtime reference to `edge.js`/jQuery left under `src/`, `web/src/` or
   `public/`.

## Exit criteria (met)

- `git grep -n "edge.js\|resources/views" src web public scripts Dockerfile` →
  only historical docs/comments.
- `git grep -n "jquery\|datatables\|select2\|vex\.combined\|bootbox\|sweetalert\|jquery.bracket\|underscore-min\|mustache.min" -- public web/src src` → only
  bundled CSS text in `public/css/app.css` (select2/DataTables theme rules compiled
  into the legacy stylesheet) and `public/pertandingan/lib/confirm/jquery-confirm.min.css`
  (kept CSS with no JS widget), plus source comments describing the removed widgets.
- 73 manifest routes still answer as designed: 27 page GETs = SPA shell, 29 POST
  = handlers, 17 server-only GETs = handlers/files.
- Every page in the inventory renders from React with the legacy CSS classes.
- `DataTable` is used on every formerly-DataTables table.
- All gates green; Docker image boots with the SPA and no Edge imports.
