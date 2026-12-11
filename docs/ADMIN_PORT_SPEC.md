# Admin pages port spec — Edge.js + jQuery → React

**Status:** specification only. No application code was changed while writing this
document; it is the read-only analysis of the frozen admin UI and the contract the
React port must reproduce.

**Scope:** the 20 admin pages listed in `docs/REACT_FULL_MIGRATION.md:56-82`
(tournament, kategori, peserta, undian, jadwal, rekap) plus the shared AdminKit
shell (`resources/views/layouts/layout.edge`). Live-scoring pages
(`tanding/*`, `seni/*`, `tanding/admin`, `seni/admin`) are out of scope except
where an admin page links to them; their DOM/JS contract is audit 06 §4.

**Source of truth:** the Edge templates and the Bun handlers are frozen. Where
the rewrite already deviates (documented 404/500 behaviour, redirect instead of
crash), this spec says so and cites the deviation site.

**Provenance convention:** `path:line` is repo-relative. The JSON seam and the
route-table scaffolding have already landed: screen paths are declared once in
`shared/*.ts` (e.g. `shared/tournament.ts:54`, `shared/kategori.ts:71`,
`shared/peserta.ts:28-36`, `shared/jadwal.ts:32-37`), one route module per area
registers them (`src/api/routes/index.ts:16-26`; per-area modules under
`src/api/routes/`). **All screen endpoints and loaders described below are
landed** (`src/api/screens/{tournament,tournaments,kategori,peserta,undian,jadwal,rekap}.ts`).
Domain functions, handlers, routes and status codes are existing code and are
cited.

**Already-built foundation used by every page**

| Piece | Where | Contract |
|---|---|---|
| JSON seam | `src/api/index.ts:140-207` | `handleApi` matches the pathname (`matchApiPath`, `:90-130`): static segments literal, `:name` captures one segment, first match wins, so route modules list static paths before dynamic ones. Query strings are not part of matching; screen query params (`?id=`, `?type=`) are read from `deps.request` in the area route module (e.g. `src/api/routes/tournament.ts:7-11`). Success is `{ data: … }`, failure `{ error: { code, message } }` (`shared/http.ts:60-83`). Unknown `/api/*` path → 404 JSON. |
| Screen module convention | `src/api/screens/tournaments.ts:1-29`, `src/api/screens/tournament.ts:1-44` | One pure `deps → data` loader per screen, zod-projected via a shared schema; the path constant is shared (`shared/*.ts`) and registered in an area route module (`src/api/routes/<area>.ts`, assembled in `src/api/routes/index.ts:16-26`). |
| SPA fetch/validation | `web/src/api.ts:64-87` | `fetchScreen(url, schema)`; throws typed `ApiError` on non-2xx/HTML/invalid DTO. |
| CSRF bootstrap | `src/api/csrf.ts:26-40`, `web/src/queries.ts:28-35` | `GET /api/v2/csrf` → `{ data: { token } }` and sets the signed `csrf-secret` cookie (2 h, `src/config.ts:40-45`). The token is the `_csrf` value; header alternative is `x-csrf-token`. |
| Shell | `web/src/layout/AdminLayout.tsx:1-229` | Existing 1:1 port of `layouts/layout.edge`; still missing the two "Buat Jadwal" sidebar CTAs (see §2.1). |
| Table wrapper | `web/src/components/DataTable.tsx:1-70` | Landed shared `react-data-table-component@8` wrapper: `columns/data/keyField`, `searchable`/`searchPlaceholder`/`searchText`, `defaultSortFieldId/Asc`, `paginationPerPage`/`paginationRowsPerPageOptions`, `noDataText`, `striped`, `actions`; keeps the legacy column order/labels/actions. |
| Mutation helpers | `web/src/lib/mutations.ts` | Landed CSRF helpers: `getCsrfToken()` (cached, `/api/v2/csrf`), `postLegacyJson(url, fields)` (urlencoded POST + `_csrf` + `x-csrf-token`, returns/consumes JSON), `submitLegacyForm(url, fields, {confirmMessage})` (builds a hidden form so the browser follows the 302 and the SPA remounts), `submitMultipartForm(url, fields, {confirmMessage})` (logo upload). |

---

## 1. Summary table

`DT` = a legacy DataTables instance (all four configurations are listed in §2.3).
`→ 302` means the handler answers a 302 redirect (`ctx.route`/`ctx.redirect`,
`src/http/context.ts:262-268`); the React screen follows it like the browser.

| URL | Edge view | Data loader (domain fn) | Mutation endpoint + payload | Table? columns | jQuery behaviour replaced |
|---|---|---|---|---|---|
| `/tournament` | `tournament/index.edge` | `GET /api/v2/screens/tournaments` → `getTournamentList` (`src/domain/tournament.ts:63`; endpoint exists, `src/api/screens/tournaments.ts:16`) | `POST /tournament/activate` `{_csrf,id}` → 302 `/tournament`; `POST /tournament/delete` `{_csrf,id}` → 302 | DT `#datatables-turnamen` (`responsive`, no length change): No / Nama / Tempat / Waktu / Aktif / actions | `vex.dialog.confirm` activate & delete → `$.ajax` POST → `location.reload` (`public/js/digisilat-admin.js:47-85,218-219`); DataTables init (`:16-19`) |
| `/tournament/create` | `tournament/create.edge` | none (form only) | `POST /tournament/save` `{_csrf,nama,tempat,waktu}` → 302 `/tournament` | – | none (native form) |
| `/tournament/edit/:id` | `tournament/edit.edge` | `GET /api/v2/screens/tournament-edit?id=` → `findTournamentById` (`src/domain/tournament.ts:117`) | `POST /tournament/update` multipart `{_csrf,id,nama,tempat,waktu,url_logo_1?,url_logo_2?,logo_1?,logo_2?}` → 302 `/tournament` | – | logo "X Ganti" swap (`public/js/digisilat-admin.js:225-232`) |
| `/kategori` | `kategori/index.edge` | `GET /api/v2/screens/kategori` → `getKategoriList` + `getKategoriSeniList` (`src/domain/kategori.ts:61-71`) | `POST /kategori/save` `{_csrf,nama,type}`; `POST /kategori/update` `{_csrf,id,nama,type}`; `POST /kategori/delete` `{_csrf,id,type}` → 302 `/kategori`; `GET /kategori-seni/delete/:id` → 302 | DT ×3 `.datatables-kategori`: Kontingen/Kelas: No / Nama / actions; Seni: No / Nama / Jenis / actions | `select2`-free; `vex.dialog` create/edit, confirm delete, `toTypeName`, `$.ajax` + reload (`public/js/digisilat-admin.js:87-191,220-222`); DataTables (`:21-27`) |
| `/kategori-seni/create` | `kategori/create_seni.edge` | none (form only) | `POST /kategori-seni/save` `{_csrf,nama,jenis}` → 302 `/kategori` | – | none |
| `/kategori-seni/edit/:id` | `kategori/edit_seni.edge` | `GET /api/v2/screens/kategori-seni-edit?id=` → `findKategoriSeniById` (`src/domain/kategori.ts:205`) | `POST /kategori-seni/update` `{_csrf,id,nama,jenis}` → 302 `/kategori` | – | none |
| `/peserta/tanding` | `peserta/tanding.edge` | `GET /api/v2/screens/peserta-tanding` → `getPesilatTandingList` (`src/domain/peserta.ts:80`) | `POST /peserta/delete/tanding` `{_csrf,id,type:"tanding"}` → 302 `/peserta/tanding` | DT `.datatables-kategori`: No / Nama / Kelas / Kontingen / actions | `vex.dialog.confirm` delete → `$.ajax` → reload (`:193-216,223`) |
| `/peserta/seni` | `peserta/seni.edge` | `GET /api/v2/screens/peserta-seni` → `getPesilatSeniList` (`src/domain/peserta.ts:88`) | `POST /peserta/delete/seni` `{_csrf,id,type:"seni"}` → 302 `/peserta/seni` | same DT: No / Nama / **Kategori** / Kontingen / actions | same delete confirm |
| `/peserta/official` | `peserta/official.edge` | `GET /api/v2/screens/peserta-official` → `getOfficialList` (`src/domain/peserta.ts:106`) | `POST /peserta/delete/official` `{_csrf,id,type:"official"}` → 302 `/peserta/official` | same DT: No / Nama / Kontingen / **Jabatan** / actions | same delete confirm |
| `/peserta/create/:type` | `peserta/create.edge` | `GET /api/v2/screens/peserta-form?type=` → `getKategoriListByType('KONTINGEN'\|'KELAS'\|'SENI'\|'JABATAN')` (`src/domain/kategori.ts:74`) | `POST /peserta/save/:type` `{_csrf,type,nama,(kelas\|kategoriSeni\|jabatan),kontingen}` → 302 per type | – | none (native form) |
| `/peserta/edit/:type/:id` | `peserta/edit.edge` | `GET /api/v2/screens/peserta-form?type=&id=` → `findPeserta` + the same 4 lists (`src/domain/peserta.ts:117`) | `POST /peserta/update/:type` `{_csrf,id,type,nama,…}` → 302 per type | – | none |
| `/peserta/create-group/:type` | `peserta/create-group-tanding.edge` | `GET /api/v2/screens/peserta-group-form?type=tanding` → `getKelasList` + `getKontingenList` (`src/domain/kategori.ts:96-102`) | `POST /peserta/save-group/:type` `{_csrf,type,kontingen,nama[],kelas[]}` → 302 `/peserta/tanding` (or back on unknown kontingen) | – | Mustache row cloning (`.js-peserta-add-group-item`) and the outside-the-form submit button (`:827-841`) |
| `/peserta/create-group-seni` | `peserta/create-group-seni.edge` | `GET /api/v2/screens/peserta-group-form?type=seni` → `getKategoriListByType('SENI')` + `getKontingenList` | `POST /peserta/save-group-seni` `{_csrf,kontingen,nama[],kategori[]}` → 302 `/peserta/seni` (or back) | – | same Mustache clone + external submit |
| `/undian/tanding` | `undian/tanding.edge` | `GET /api/v2/screens/undian-tanding?kelas=` → `getUndianTandingPage` (`src/domain/undian.ts:316`) | `POST /undian/undi` `{_csrf,kategori,type:"tanding"}` → 302 `/undian/tanding`; `GET /undian/lock?tipe=tanding&id=`; `POST /undian/export` `{_csrf,id}` → JSON `{filename}` then `GET /file/download?filename=` | DT `.datatables-undian` (`pageLength:50`): No / Nama / Kelas / Kontingen / Nomor Undian | `select2` + auto-submit (`:10-14`); `vex` draw slot-machine (`:243-289`); `swal` export + hidden download form (`:780-808`); `jquery.bracket` init (`:312-377`); DataTables (`:29-36`) |
| `/undian/seni` | `undian/seni.edge` | `GET /api/v2/screens/undian-seni?kategori=` → `getUndianSeniPage` (`src/domain/undian.ts:369`) | `POST /undian/undi` `{_csrf,kategori,type:"seni"}`; `GET /undian/lock?tipe=seni&id=` | DT `.datatables-kategori`: No / Nama / **Kategori** / Kontingen / Nomor Undian | `select2` + auto-submit; `vex` draw; no bracket/export |
| `/undian/bagan` | `undian/bagan.edge` | `GET /api/v2/screens/undian-bagan` → `getSetting('TEMPLATE_BAGAN')` (`src/http/handlers/undian.ts:66-70`) | – | – | XHR `GET /template-bagan.json`; 49 `jquery.bracket` instances `i=2..50` (`:379-422`) |
| `/pertandingan/jadwal/tanding` | `jadwal/tanding.edge` | `GET /api/v2/screens/jadwal-tanding?kelas=` → `getJadwalTandingPage(active, {kelas})` (`src/domain/jadwal-tanding.ts:419`) | `POST /pertandingan/jadwal/update-gelanggang` `{_csrf,jumlah_gelanggang}`; `POST …/update-partai` `{_csrf,id,nomor_gelanggang,nomor_partai}`; `POST /pertandingan/jadwal/mulai-pertandingan` `{_csrf,id,nomor_gelanggang,status}`; `GET …/reset-gelanggang`; `POST /pertandingan/bracket-info` `{_csrf,kelas}` (JSON) | DT ×N `.datatables-pertandingan` (ordering off): Partai / Gelanggang / Kelas / Sudut Merah / Sudut Biru / Jenis / Status / Pemenang / Alasan Kemenangan / action; DT ×N `.datatables-kategori` per gelanggang: No Partai / Kelas / Sudut Merah / Sudut Biru / Jenis / Status / action | `select2` + auto-submit; `$.ajax` bracket-info; `vex` "Atur" partai dialog; `$.ajax` start/stop + socket emit + reload (`:442-637,852-871`); DataTables (`:38-45`) |
| `/pertandingan/jadwal/seni` | `jadwal/seni.edge` | `GET /api/v2/screens/jadwal-seni?kategori=` → `buildJadwalSeniLocals(tournamentId, kategori)` (`src/domain/jadwal-seni.ts:301`) | `POST …/update-pool` `{_csrf,jumlah_pool}`; `POST …/update-partai-seni` `{_csrf,id,nomor_pool,nomor_penampil}`; `POST /seni/jadwal/mulai-pertandingan` `{_csrf,id,nomor_pool,status}`; `GET …/reset-pool`; `GET …/reset-penampil` | DT ×N `.datatables-pertandingan`: Pool / Kategori / Nama / Kontingen / Nomor Penampil / Status / Nilai Akhir / action; DT ×N `.datatables-kategori` per pool: Kategori / Nama / Kontingen / Nomor Penampil / Status / Nilai Akhir / action | `select2` + auto-submit; `vex` "Atur" pool/penampil dialog; `$.ajax` start/stop + reload (`:535-589,615-637`); DataTables |
| `/pertandingan/rekap-juara` | `rekap/rekap-juara.edge` | `GET /api/v2/screens/rekap-juara` → `getKelasList` + `getRekapJuara` per class (`src/domain/rekap.ts:133,175`) | – (both GET and POST exist for parity, `src/routes/manifest.ts:66-67`; body/query `kelas` ignored) | plain `table table-bordered` (**not** DT): Kelas / Juara / Nama / Kontingen, 4 `<tr>` per class with `rowspan="4"` | none |
| `/pertandingan/rekap-medali` | `rekap/rekap-medali.edge` | `GET /api/v2/screens/rekap-medali` → `getRekapMedali` (`src/domain/rekap.ts:242`) | – (GET+POST parity, `src/routes/manifest.ts:68-69`) | plain `table table-bordered` (**not** DT): No / Kontingen / one `colspan=3` group per kelas (E/P/PG) / E / P / PG / Total | none |

Also routed but **not** one of the 20 admin screens:

- `GET|POST /pertandingan/rekap-medali-seni` answers the documented **501**
  (`src/http/handlers/jadwal-tanding.ts:137-141`); the legacy service rendered a
  missing view (`docs/audit/01-http-routes.md:164`). The path constant and the
  route are registered (`REKAP_MEDALI_SENI_SCREEN_PATH`, `shared/jadwal.ts:37`);
  the loader throws `ApiError('INTERNAL', …, 501)`
  (`src/api/screens/rekap.ts:156-161`). No data screen and no success schema
  should be built; the SPA only renders the 501 error state.
- `GET /pertandingan/lihat-jadwal/pool/:nomor_pool` (read-only pool print table,
  inventory #23) has a screen contract too
  (`SENI_JADWAL_SCREEN_PATH = '/api/v2/screens/seni-jadwal/pool/:nomor_pool'`,
  `shared/jadwal.ts:34,196-220`; the seam supports `:param` segments) but
  belongs to the **live/seni** workstream
  (`web/src/screens/live/seni/SeniJadwal.tsx`), not to this document.

---

## 2. Cross-cutting contracts

### 2.1 Shell — `layouts/layout.edge` (and `web/src/layout/AdminLayout.tsx`)

| Item | Legacy contract | React status / requirement |
|---|---|---|
| CSRF delivery | `<div class="wrapper" data-csrf="{{ csrfToken }}">` (`layout.edge:22`) is the only source the admin JS reads (`digisilat-admin.js:4-8`); forms use `csrfField()` | `AdminLayout` renders `.wrapper` **without** `data-csrf`; the SPA must call `GET /api/v2/csrf` (already `web/src/queries.ts:28-35`) and pass the token into every POST |
| Active tournament | `@if(activeTournament != null)` → `<span class="badge bg-primary">Turnamen : {{activeTournament.nama}}</span>` (`layout.edge:128-132`) | Already ported (`AdminLayout.tsx:169-173`) using the `is_active === 1` row of the tournaments query |
| Sidebar | order/icons/`url.includes(...)` active rule (`layout.edge:29-121`) | Already ported (`AdminLayout.tsx:49-149`); the `url` global is **pathname only** (`src/http/context.ts:274-281`), which is why `?kategori=` does not mark "Kategori" active |
| Schedule flags | `@if(activeTournament.jadwal_generated)` else sidebar CTA `button.btn.btn-primary.js-turnamen-generate-jadwal[data-url=…generateJadwal]` (`layout.edge:71-86`); same for `jadwal_seni_generated` (`:87-102`); Rekap header+links only when **both** (`:103-117`) | Links ported; **CTAs deliberately omitted** today (`web/src/layout/AdminLayout.tsx:21-27`). Port them as confirm-then-`GET` buttons: `swal({title:"Perhatian", text:"Apabila Jadwal Telah Dibuat Maka Undian Sudah Tidak Bisa Diubah", icon:"warning", buttons:["Cancel","Buat"]})`, then `window.location.href = data-url` (`digisilat-admin.js:466-478`). Both generate routes are **GET-with-side-effects** guarded against cross-origin (`src/http/guards.ts:24-34`) |
| Flash | `@include('partials/flash')` on 9 pages (`partials/flash.edge:1-20`); the app never writes it, so it never renders (audit 06 §3.0, `docs/audit/01-http-routes.md:63-65`). The rewrite shares an empty `flash` (or reads a `flash` cookie parsed at `src/http/context.ts:160-172`) | No alert component needed for happy paths; keep an error banner only for API failures |
| Sidebar CTAs / brand | brand `href="/"` (`layout.edge:25`) → SPA `/` redirects to `/tournament` (`web/src/router.tsx:33-39`) | keep |
| Scripts to delete | `layout.edge:166-182` loads jQuery, sweetalert, bootbox, `js/datatables.js`, vex, select2, odometer, bracket, underscore, socket.io, mustache, `js/digisilat-admin.js`, plus `vex.defaultOptions` and `partials/mustache` | replaced by DataTable/modals; `socket.io-client` only where the socket emit survives (§7.1) |

### 2.2 Mutations, CSRF and redirects (applies to every page)

- All write routes are **POST** + CSRF double-submit: `_csrf` field or
  `x-csrf-token` header; missing/invalid → **403 HTML**
  (`src/app.ts:95-99`, `src/http/response.ts:97-103`). The SPA obtains the token
  from `/api/v2/csrf` through `getCsrfToken()` (`web/src/lib/mutations.ts:14-37`);
  a fetch-based mutation treats a 403/HTML answer as a failure and resets the
  cached token (`mutations.ts:54-93`).
- Every admin write answers **302** to a GET page (`docs/audit/01-http-routes.md:389-391`).
  Use the landed helpers:
  1. `submitLegacyForm(url, fields, {confirmMessage})` for 302 writes — it
     builds a hidden form, so the browser follows the redirect and the SPA
     remounts with fresh data (`web/src/lib/mutations.ts:95-131`). This is what
     create/update/delete/activate/lock/bootstrap actions need;
  2. `postLegacyJson(url, fields)` for JSON-answering POSTs
     (`web/src/lib/mutations.ts:54-93`); for endpoints that redirect it returns
     `null` after following the 302, so only use it where the handler answers
     JSON (see the next bullet).
  A third option remains valid: an inline `<form method="post">` with hidden
  `_csrf` (precedent `web/src/screens/TournamentList.tsx:144-198`).
- JSON-answering writes keep their shapes: `/undian/export` `{filename}`,
  `/pertandingan/bracket-info` (`{bracketData,…}`), `/tournament/seed`,
  `/tournament/delete-data`, `/kategori-seni/manual-update`.
- **No auth/permissions exist**: every route is world-accessible
  (`docs/audit/01-http-routes.md:436`), and `/api/v2` is unauthenticated **by
  decision** (`src/api/index.ts:16-19`). Do not add a login gate or hide actions
  by role; the only protections are CSRF (POST) and the same-origin guard for 9
  state-changing GETs (`src/http/guards.ts:1-75`).
- No-active-tournament: the admin handlers redirect to `/tournament`
  (`src/http/handler-helpers.ts:73-75` and every `requireTournament` call in
  `src/http/handlers/admin.ts`). The screen loaders either return `tournament: null` (kategori,
  `src/api/screens/kategori.ts:30-66`; peserta, `src/api/screens/peserta.ts:1-12`)
  or throw `NOT_FOUND` (undian/jadwal/rekap, e.g. `src/api/screens/jadwal.ts:50-56`);
  either way the React screen navigates to `/tournament` (or shows the notice)
  instead of rendering a 500.

### 2.3 DataTables → `react-data-table-component` mapping

Four configurations exist (`public/js/digisilat-admin.js:16-45`). Carry each
table's options onto the shared `DataTable` wrapper as explicit props; do not
fall back to RDT defaults (`docs/REACT_FULL_MIGRATION.md:43-46`).

| Legacy selector | Init options | `DataTable` props |
|---|---|---|
| `#datatables-turnamen` (`tournament/index.edge:23`) | `{responsive:true, lengthChange:false}` | `searchable`, `pagination` (default page size), `defaultSortAsc`; `paginationRowsPerPageOptions` restricted (legacy hid the selector) |
| `.datatables-kategori` (`kategori/index.edge:30,66`; `peserta/*.edge:27/22`; `jadwal/tanding.edge:137`; `jadwal/seni.edge:112`) | `{responsive:true, lengthChange:false}` | same; every instance gets its own search/pager |
| `.datatables-undian` (`undian/tanding.edge:58`) | `{responsive:true, lengthChange:false, pageLength:50}` | `paginationPerPage={50}` (fixed selector option list) |
| `.datatables-pertandingan` (`jadwal/tanding.edge:42`; `jadwal/seni.edge:36`) | `{responsive:true, lengthChange:false, ordering:false}` | **no `sortable` column**; page size default; selector restricted |

The wrapper's defaults are `searchable=true`, `paginationPerPage=10` and a
`[10,25,50,100]` selector (`web/src/components/DataTable.tsx:19-38`).
DataTables `lengthChange:false` hid the selector, so pass a single-option
`paginationRowsPerPageOptions` (or hide it) to keep the legacy chrome; do not
add sorting to `.datatables-pertandingan` (the wrapper sorts only columns whose
definition sets `sortable`).

Legacy column width hints (`width="5%"`/`"40%"`/`"20%"`/`"15%"`, `style="width:100%"`)
are part of the visible layout; RDT columns should keep `width`/`minWidth`/`grow`
proportionally. DataTables injects search/paging chrome inside `.card-body`
above the table; keep the same DOM position (no extra wrapper) so
`.table-full-width` and card spacing are unchanged.

### 2.4 Shared row shapes the screen DTOs are built from

All DB rows are snake_case (SQLite columns, `src/db/schema.ts`). The Edge
templates read exactly these keys, so scalar spellings must survive the DTO
projection; nested relations are flattened to `{id,nama}` refs (see the loader
rule at the end of this section).

| Shape | Fields read by the frozen views |
|---|---|
| `Tournament` | `id, nama, tempat, waktu, is_active, logo_1, logo_2, jadwal_generated, jumlah_gelanggang, jadwal_seni_generated, jumlah_pool` (`src/db/schema.ts:71-87`) |
| `Kelas` / `Kontingen` / `Jabatan` | `id, nama, tournament_id, created_at, updated_at` |
| `KategoriSeni` | `id, nama, jenis ('TUNGGAL'\|'GANDA'\|'REGU'), tournament_id` |
| `KategoriGroup` | `{type:'KONTINGEN'\|'KELAS', name:'Kontingen'\|'Kelas', list: rows[]}` (`src/db/repos.ts:316-329`; golden shape `legacy/fixtures/services/kategori-list.json`) |
| `PesilatWithRelations` | `{id,nama,kelas_id,kontingen_id,tournament_id, kelas: Kelas\|null, kontingen: Kontingen\|null}` (`src/db/repos.ts:78-81`) |
| `PesilatSeniListRow` | `{id,nama,kategori_seni_id,kontingen_id,tournament_id, kategoriSeni: KategoriSeni\|null, kontingen}` — relation key is **camelCase `kategoriSeni`** (`src/domain/peserta.ts:50-53`) |
| `OfficialWithRelations` | `{id,nama,jabatan_id,kontingen_id,tournament_id, jabatan: Jabatan\|null, kontingen}` (`src/db/repos.ts:90-94`) |
| `Undian` | `{id,type,tournament_id,kelas_id,kategori_seni_id,draw_count,is_locked}` (`src/db/schema.ts:306-327`) |
| `PertandinganListItem` | `{id,nomor_partai,nomor_gelanggang,kelas:{id,nama}\|null,jenis,status:{name,value},pemenang,alasan_kemenangan,ronde, merah, biru}` where `merah`/`biru` = `PesilatSnapshot` (`{id,nama,kontingen:{id,nama},…}`) \| `{isBye:true}` \| `null` (`src/domain/jadwal-tanding.ts:102-125`, `src/db/snapshots.ts:33-43`) |
| `SeniScheduleRow` | `{id,nomor_pool,nomor_penampil,status:{name,value},skor_akhir, kategori: KategoriSeni\|null, pesilat:{id,nama}\|null, kontingen: Kontingen\|null}` (`src/domain/jadwal-seni.ts:86-92`) |
| `RekapJuaraView` | `{kelas: Kelas, tournament, juaraList, juara1?, juara2?, juara3: JuaraEntry[]}`; `JuaraEntry = {nomorJuara:1\|2\|3, pesilat: PesilatSnapshot\|{isBye:true}}` (`src/domain/rekap.ts:63-70`, `src/db/repos.ts:1352-1364`) |
| `RekapMedali` | `{tournament, kelasList:[{kelas_id,nama}], kontingenList:[{id,nama}], rekapList: Record<kontingenId,{kontingen,medali,jumlah:{emas,perak,perunggu,total},jumlahPerKelas:Record<kelasId,{emas?,perak?,perunggu?}>}>}` (`src/domain/rekap.ts:72-106`) |
| Status labels | `{name:'BELUM_DIMULAI'\|'BERJALAN'\|'SELESAI', value:'Belum Dimulai'\|'Sedang Berjalan'\|'Selesai'}` (`src/db/repos.ts:1666-1675`); unknown values are mapped to `BELUM_DIMULAI` |

Loader rule: resolve the active tournament yourself
(`findActiveTournament`, `src/db/repos.ts:100-102`) rather than importing the
HTTP helper (`src/http/tournament.ts` opens its own read-only handle). Two
conventions have already landed and the remaining loaders follow them:

- **kategori/peserta** return `tournament: null` (and empty option lists) so
  the SPA redirects to `/tournament` (`src/api/screens/kategori.ts:30-66`,
  `src/api/screens/peserta.ts:1-12`);
- **undian/jadwal/rekap** throw `ApiError('NOT_FOUND', 'Belum ada turnamen
  aktif. Aktifkan turnamen terlebih dahulu.')` (`src/api/screens/undian.ts:36-41`,
  `src/api/screens/jadwal.ts:50-56`, `src/api/screens/rekap.ts:48-54`); the
  screen renders that as the no-tournament state (same outcome: link to
  `/tournament`);
- **tournament-edit** is a single-row loader: no tournament header,
  `BAD_REQUEST` for a missing `id`, `NOT_FOUND` for an unknown row.
  None of them may 500 for a missing tournament.

The DTO is a projection, not the DB row: relations are flattened to
`{id,nama}` (or `{id,nama,jenis}` for kategori seni) and only the fields the
Edge view printed are exposed — see the landed schemas in `shared/peserta.ts`
(`PesertaTandingRow`/`PesertaSeniRow`/`PesertaOfficialRow`), `shared/kategori.ts`
and `shared/jadwal.ts` (`namedRefSchema`, `tandingPesertaSchema`,
`rekapJuaraRowSchema`, …). Scalar keys stay snake_case (`nomor_partai`,
`nomor_gelanggang`, `alasan_kemenangan`, …). The old `tournamentRowSchema`
(`shared/tournament.ts:17-27`) omits `jumlah_gelanggang`/`jumlah_pool`; the
jadwal/rekap schemas solve that with `scheduleTournamentSchema`
(`shared/jadwal.ts:44-53`, nullable `jumlah_*`).

---

## 3. Tournament

### 3.1 `/tournament` — list

1. **URL/handler/view:** `GET /tournament` → `TournamentController.index`
   (`src/routes/manifest.ts:23`) → `src/http/handlers/admin.ts:80-82` →
   `resources/views/tournament/index.edge`.
2. **Data:** one local, `tournamentList` (full `Tournament[]`, id ascending —
   `listTournaments` `src/db/repos.ts:105-107`). View usage:
   `@each(tournament in tournamentList)` (`:35`),
   `{{ ($loop.index + 1) }}` (`:37`), `{{ tournament.nama }}` (`:38`),
   `{{ tournament.tempat }}` (`:39`), `{{ tournament.waktu }}` (`:40`),
   `@if(tournament.is_active == true)` (`:42`),
   `{{tournament.id}}` in `data-id` (`:45,51`),
   `route('TournamentController.edit',{id: tournament.id})` (`:49`).
3. **Screen endpoint:** `GET /api/v2/screens/tournaments` — **already exists**
   (`src/api/screens/tournaments.ts:16-29`), calls `getTournamentList` and
   projects `id/nama/tempat/waktu/is_active/jadwal_generated/jadwal_seni_generated`.
   No new endpoint is needed for the list.
4. **Form fields:** none on the page. Actions post hidden `id` + `_csrf`:
   activate (`POST /tournament/activate`) and delete (`POST /tournament/delete`),
   both `request.only(['id'])` (`src/http/handlers/admin.ts:119-134`), both
   answer **302 `/tournament`**. Delete is only rendered for inactive rows
   (`:50-52`).
5. **Table:** `#datatables-turnamen` + `table table-striped table-full-width`
   (`:23`); DataTables `{responsive:true, lengthChange:false}`
   (`digisilat-admin.js:16-19`). Columns in order:
   `No` (width 5%) · `Nama` · `Tempat` · `Waktu` · `Aktif` · actions (15%).
   Active cell: `span.badge.bg-success` **Aktif** when
   `is_active == true`, else `button.btn.btn-sm.btn-primary.js-turnamen-activate`
   **Aktifkan**. Actions: edit `a.btn.btn-sm.btn-info` with
   `<i class="fas fa-edit">`; delete `button.btn.btn-sm.btn-danger.js-turnamen-delete`
   with `<i class="fas fa-trash">`, inactive rows only.
6. **jQuery/vex replaced:** `vex.dialog.confirm({yesText:'Yes',
   message:'Yakin ingin mengaktifkan turnamen ?'})` (`:61-72`) and
   `'Yakin ingin menghapus turnamen ?'` (`:74-85`), each on confirm doing
   `$.ajax({method:'POST', url, data:{_csrf,id}})`, then
   `window.location.reload()` (`:47-59`). React: `<form>` + hidden `_csrf`/`id`
   or the mutation helper; confirmation via `window.confirm` with the same copy
   (precedent `web/src/screens/TournamentList.tsx:148-153,181-185`).
7. **CSS/ids/quirks:** `#datatables-turnamen`, `table-full-width`
   (`public/css/digisilat-admin.css:8-10`), `card`, `card-header`, `card-body`,
   `card-title`, `float-end`, `btn btn-primary`, `btn-sm btn-info/danger`,
   `badge bg-success`. The delete `data-url` is emitted **unquoted**
   (`index.edge:51` — `data-url={{ … }}`); React/JSX always quotes, so this is a
   tolerated byte difference (audit 06 §6.2).
8. **Edge cases:** empty list → empty `<tbody>` (no message; React should add a
   visible empty state only if agreed, otherwise keep the blank table); no active
   tournament is fine (this page is the fallback target); CSRF failure = 403
   HTML; delete swallows errors (`admin.ts:119-128`) and still redirects; flash
   never appears.

### 3.2 `/tournament/create` — form

1. **URL/handler/view:** `GET /tournament/create` → `TournamentController.create`
   (`manifest.ts:24`) → `admin.ts:84-86` → `tournament/create.edge`.
2. **Data:** none.
3. **Screen endpoint:** none (static form). Only `GET /api/v2/csrf` is needed.
4. **Form:** `<form method="POST" action="{{ route('TournamentController.save') }}">`
   (`create.edge:16`), `{{ csrfField() }}` (`:17`). Fields:

   | name | type | required | placeholder | value |
   |---|---|---|---|---|
   | `nama` | text `#nama` | yes | `Nama Turnamen` | `""` |
   | `tempat` | text `#tempat` | yes | `Tempat Pelaksanaan Turnamen` | `""` |
   | `waktu` | text `#waktu` | yes | `Waktu Pelaksanaan Turnamen` | `""` |
   | `_csrf` | hidden | – | – | token |

   Submit `button.btn.btn-primary` **Simpan** (`:34`). POST `/tournament/save`
   → `createTournament` (`admin.ts:88-92`) → **302 `/tournament`**. No file
   upload here (logos are on the edit page).
5. **Table:** none.
6. **jQuery:** none.
7. **CSS/quirks:** `container-fluid p-0`, heading `h3` **Tambah Turnamen Baru**,
   two `col-md-6` rows (`nama`+`tempat`, then `waktu`), `form-label`,
   `form-control`, `btn btn-primary`.
8. **Edge cases:** POST without active tournament works; missing/blank required
   values are only blocked by the browser (`required`); the service inserts
   whatever arrives without validation (`docs/audit/01-http-routes.md:204`).

### 3.3 `/tournament/edit/:id` — form with logo uploads

1. **URL/handler/view:** `GET /tournament/edit/:id` → `TournamentController.edit`
   (`manifest.ts:26`) → `admin.ts:94-98` (`findTournamentById`; missing row →
   `ctx.notFound()`) → `tournament/edit.edge`.
2. **Data:** local `tournament`: `id`, `nama`, `tempat`, `waktu`, `logo_1`,
   `logo_2`. Usage: `value="{{tournament.nama|tempat|waktu}}"` (`:31,35,41`),
   `@if(tournament.logo_1)` → `src="{{tournament.logo_1}}"`
   (`:50-54`), same for `logo_2` (`:61-69`), hidden `id` (`:27`).
3. **Screen endpoint:** `GET /api/v2/screens/tournament-edit?id=<id>` — **landed**
   (`TOURNAMENT_EDIT_SCREEN_PATH`, `shared/tournament.ts:54`; loader
   `src/api/screens/tournament.ts:19-44`). It calls `findTournamentById`
   (`src/domain/tournament.ts:117`) and projects
   `id/nama/tempat/waktu/logo_1/logo_2`. Missing/empty `id` → `BAD_REQUEST`
   (400), unknown row → `NOT_FOUND` (404) — the handler already 404s.
4. **Form:** `<form method="POST" enctype="multipart/form-data"
   action="{{ route('TournamentController.update') }}">` (`edit.edge:23`),
   `{{ csrfField() }}` (`:26`), hidden `id` (`:27`), `nama`/`tempat`/`waktu`
   text+required with current values (`:31,35,41`), submit **Simpan** (`:74`).

   | name | type | required | value | notes |
   |---|---|---|---|---|
   | `id` | hidden | – | `tournament.id` | |
   | `nama` | text | yes | current | |
   | `tempat` | text | yes | current | |
   | `waktu` | text | yes | current | |
   | `url_logo_1` | hidden | – | current `logo_1` | **only when a logo exists** (`:54`) |
   | `url_logo_2` | hidden | – | current `logo_2` | only when a logo exists (`:65`) |
   | `logo_1` | file | – | – | rendered when there is **no** current logo (`:57`), or after "X Ganti" replaces the block (`:225-232`) |
   | `logo_2` | file | – | – | same (`:68`) |

   Server: `request.only(['id','nama','tempat','waktu','url_logo_1','url_logo_2'])`;
   if `url_logo_1` is falsy it calls `uploadImage('logo_1', ctx)` (image only,
   10 MB, stored as `/uploads/<12-char-uuid>-<clientName>` — `src/domain/uploads.ts:47-75`),
   same for `logo_2`; then `updateTournament` (`admin.ts:100-117`) → **302
   `/tournament`**; unknown id → 404. Multipart is the only upload path in the app.
5. **Table:** none.
6. **jQuery replaced:** `.js-tournament-change-image` (direct click handler,
   `digisilat-admin.js:225-232`): empty the closest `<div>`, then inject
   `<label class="form-label">{data-label}</label><input type="file"
   class="form-control" name="{data-name}">`. Removing the block also removes the
   hidden `url_logo_*`, which is what makes the server upload the new file.
   React: local state `logo1Replaced`/`logo2Replaced`; when true render the file
   input instead of the thumbnail/hidden pair.
7. **CSS/ids/quirks:** page heading is **"Tambah Turnamen Baru"** even on edit
   (copy bug, `edit.edge:8`); breadcrumb `DigiSilat / Edit Turnamen` (`:12-17`);
   logos in `col-md-6` with inline `style="width:30%"` (`:49,60`);
   `img-thumbnail pe-2` (`:52,63`); button text has a leading space, `" X Ganti"`
   (`:53,64`) — preserve (`docs/audit/06-ui-views.md:588`). Exact card/row
   structure matters only visually.
8. **Edge cases:** current-logo branch has **no** file input; the no-logo branch
   has **no** hidden `url_logo_*`; submitting with an empty file input sends the
   field as empty and the server writes `null` (clears the logo) — the legacy
   behaviour; a non-image or >10 MB file behaves as "no file" (`src/domain/uploads.ts:51-62`);
   CSRF 403 HTML; 404 for unknown id.

---

## 4. Kategori

### 4.1 `/kategori` — master-data list + AJAX CRUD

1. **URL/handler/view:** `GET /kategori` → `KategoriController.index`
   (`manifest.ts:32`) → `admin.ts:158-166` → `kategori/index.edge`.
2. **Data:** `typeList` = `[ {type:'KONTINGEN', name:'Kontingen', list},
   {type:'KELAS', name:'Kelas', list} ]` (`src/domain/kategori.ts:61-66`,
   `src/db/repos.ts:316-329`) — **only two groups**, SENI/JABATAN are not rendered
   here; `kategoriSeniList` = raw `KategoriSeni[]` (`kategori.ts:69-71`). Usage:
   `@each(type in typeList)` (`:20`), `data-type="{{type.type}}"` (`:24`),
   `Tambah {{type.name}}` (`:25`), `Daftar {{type.name}}` (`:27`),
   `@each(kategori in type.list)` (`:39`), `{{kategori.id}}`/`{{kategori.nama}}`
   (`:41-45`), `@each(kategori in kategoriSeniList)` (`:76`),
   `{{ kategori.jenis ? kategori.jenis : "-" }}` (`:80`),
   `route('KategoriController.editSeni',{id})` (`:82`),
   `route('KategoriController.deleteSeni',{id})` (`:83`).
3. **Screen endpoint:** `GET /api/v2/screens/kategori` — **landed**
   (`KATEGORI_SCREEN_PATH`, `shared/kategori.ts:21`; loader
   `src/api/screens/kategori.ts:43-67`). It calls `findActiveTournament`, then
   `getKategoriList(active.id)` + `getKategoriSeniList(active.id)` and projects
   `{ tournament: TournamentRow|null, typeList:[{type,name,list:[{id,nama}]}],
   kategoriSeniList:[{id,nama,jenis}] }`. With no active tournament it returns
   `tournament: null` plus empty lists (the screen redirects to `/tournament`);
   it does not 404/500.
4. **Mutations/fields:** this page has **no static form**; CRUD is dialog-based.
   - create: `POST /kategori/save` `{_csrf, type, nama}` (hidden `type` + text
     `nama`, `digisilat-admin.js:109-128`) → 302 `/kategori`; requires an active
     tournament (`admin.ts:168-176`).
   - update: `POST /kategori/update` `{_csrf,id,nama,type}` (`:146-166`) → 302;
     missing row → 404 (`admin.ts:178-183`).
   - delete: `POST /kategori/delete` `{_csrf,id,type}` (`:168-186`) → 302;
     missing row → 404 (`admin.ts:185-190`).
   - kategori seni delete: `GET /kategori-seni/delete/:id` (**link**, no confirm,
     no CSRF; same-origin-guarded) → 302 `/kategori`; a bad id throws, i.e. 500
     (`admin.ts:219-223`, `src/http/guards.ts:24-34`).
5. **Tables:** two `.datatables-kategori` cards (`:30`, `:66`) — DT
   `{responsive:true, lengthChange:false}` (`digisilat-admin.js:21-27`).
   - Kontingen card: `No` (5%) / `Nama` (80%) / actions (15%).
   - Kelas card: same columns; `type.name` drives the title/button.
   - Kategori Seni card: `No` (5%) / `Nama` (60%) / `Jenis` (20%) / actions (15%).
   Cell rendering: row number `$loop.index + 1`; Nama plain text; Jenis
   `kategori.jenis ? kategori.jenis : "-"` (missing → literal `-`); actions are
   two icon buttons (`js-kategori-edit` info, `js-kategori-delete` danger) for the
   two master tables, and two plain `<a>` links (edit info, delete danger) for the
   seni table.
6. **jQuery/vex/select2 replaced:**
   - `toTypeName(type)` maps `KONTINGEN→Kontingen`, `SENI→Kategori Seni`,
     `KELAS→Kelas`, `JABATAN→Jabatan`, default `Kategori`
     (`digisilat-admin.js:87-107`).
   - create dialog: `vex.dialog.open({message:'Tambah '+typeName, input:[hidden
     type, input[name=nama][required]], buttons:[YES 'Simpan', NO 'Kembali']})`,
     then `POST` with `{id:null,nama,type,_csrf}` and reload (`:109-144`).
   - edit dialog: reads `data()` (`id`,`url`,`nama`) from the button and the type
     from `$(this).closest('.card').find('.js-kategori-create').data('type')`;
     `message:'Edit '+typeName`, input prefilled `value=kategori.nama`;
     `saveKategori(kategori.url, kategori.id, data.nama, type)` (`:146-166`).
   - delete: `vex.dialog.confirm({yesText:'Yes', message:'Yakin ingin menghapus
     data ?'})` then `POST` + reload (`:168-191`).
   - No `select2`, no auto-submit on this page.
7. **CSS/ids/quirks:** `.js-kategori-create[data-type][data-url]`,
   `.js-kategori-edit[data-id][data-url][data-nama]`,
   `.js-kategori-delete[data-id][data-url]`, `.card`, `.card-header`,
   `.card-title`, `.float-end`, `.btn-sm.btn-info/.btn-danger`, table classes
   `table table-striped datatables-kategori table-full-width`. `data-nama` is an
   HTML attribute: names containing `"` are escaped by Edge; dialog prefill must
   read it as text, not re-inject HTML (the legacy dialog builds raw HTML —
   `input` is a string; React's JSX input value avoids the injection).
   The seni card header link is an `<a>` (not a dialog) to `/kategori-seni/create`.
8. **Edge cases:** no active tournament → 302 `/tournament` at page render
   (`admin.ts:159-161`); empty group → empty table; save/update/delete failures
   are silent (jQuery only `.done`, so a 4xx/403 leaves the dialog closed and does
   **not** reload); delete seni is a destructive GET with **no confirmation**;
   `KategoriController.update/delete` do **not** check the active tournament
   (`admin.ts:178-190`) while `save` does (`:168-176`).

### 4.2 `/kategori-seni/create` — form

1. **URL/handler/view:** `GET /kategori-seni/create` → `KategoriController.createSeni`
   (`manifest.ts:36`) → `admin.ts:192-194` → `kategori/create_seni.edge`.
2. **Data:** none (no active-tournament check here).
3. **Screen endpoint:** none (static form); only `/api/v2/csrf`.
4. **Form:** `POST {{ route('KategoriController.saveSeni') }}` (`create_seni.edge:16`)
   + `csrfField()` (`:17`). Fields:

   | name | type | required | value/options |
   |---|---|---|---|
   | `nama` | text `#nama` | yes (`required`) | `""` |
   | `jenis` | select | no attribute | exactly `TUNGGAL`, `GANDA`, `REGU` (`:25-30`) |
   | `_csrf` | hidden | – | token |

   Submit **Simpan** (`:32`). POST `/kategori-seni/save` →
   `createKategoriSeniRecord` (`admin.ts:196-204`) → **302 `/kategori`**; requires
   active tournament (redirect otherwise).
5. **Table:** none.
6. **jQuery:** none.
7. **CSS/quirks:** `container-fluid p-0`, `h3` **Tambah Kategori Seni**,
   `form-label`, `form-control`, two `col-md-6` cells, plain `select` (no select2).
8. **Edge cases:** no validation beyond `required nama`; missing/invalid `jenis`
   hits the DB CHECK (`src/db/schema.ts:118-137`) → 500; no active tournament →
   302 `/tournament` (the form itself renders, only the save redirects).

### 4.3 `/kategori-seni/edit/:id` — form

1. **URL/handler/view:** `GET /kategori-seni/edit/:id` → `KategoriController.editSeni`
   (`manifest.ts:38`) → `admin.ts:206-210` → `kategori/edit_seni.edge`.
2. **Data:** `kategori` = `KategoriSeni` (`id,nama,jenis`). Usage:
   `value="{{kategori.id}}"` (`:18`), `{{kategori.nama}}` (`:22`), and per option
   `{{kategori.jenis == 'TUNGGAL' ? 'selected' : ''}}` (`:27-29`).
3. **Screen endpoint:** `GET /api/v2/screens/kategori-seni-edit?id=` — **landed**
   (`KATEGORI_SENI_EDIT_SCREEN_PATH`, `shared/kategori.ts:71`; loader
   `src/api/screens/kategori.ts:69-92`). Calls `findKategoriSeniById`
   (`src/domain/kategori.ts:205`) and projects `{id,nama,jenis}`; missing
   id/row → 404.
4. **Form:** `POST {{ route('KategoriController.updateSeni') }}`
   (`edit_seni.edge:16`) + `csrfField()` (`:17`) + hidden `id` (`:18`); `nama`
   text required prefilled; `jenis` select with the current value `selected`;
   submit **Simpan** (`:33`). POST `/kategori-seni/update` →
   `updateKategoriSeniRecord` (`admin.ts:212-217`) → **302 `/kategori`**. A bad id
   keeps the legacy **500** (domain throws, `src/domain/kategori.ts:215-230`).
5. **Table:** none. 6. **jQuery:** none.
7. **CSS/quirks:** `selected` is emitted as an empty string in non-matching
   options (`<option value="1" >`), tolerated whitespace difference.
8. **Edge cases:** page itself 404s for a missing row (handler check), but the
   **POST** with a missing row 500s; no `jenis` validation.

---

## 5. Peserta

### 5.1 `/peserta/tanding`, `/peserta/seni`, `/peserta/official` — lists

1. **URL/handler/view:**
   - `GET /peserta/tanding` → `PesertaController.tanding` (`manifest.ts:42`) →
     `admin.ts:234-241` → `peserta/tanding.edge`;
   - `GET /peserta/seni` → `.seni` (`manifest.ts:43`) → `admin.ts:243-250` →
     `peserta/seni.edge`;
   - `GET /peserta/official` → `.official` (`manifest.ts:44`) → `admin.ts:252-259` →
     `peserta/official.edge`.
   All three require an active tournament (redirect `/tournament` otherwise).
2. **Data:** `pesilatList` (`PesilatWithRelations[]`) for tanding,
   `pesilatList` (`PesilatSeniListRow[]`) for seni, `officialList`
   (`OfficialWithRelations[]`) for official. Usage:
   `@each(pesilat in pesilatList)` (`tanding.edge:38`),
   `{{ pesilat.nama }}` (`:41`), `{{ pesilat.kelas.nama }}` (`:42`),
   `{{ pesilat.kontingen.nama }}` (`:43`),
   `route('PesertaController.edit',{type:'tanding', id: pesilat.id})` (`:45`),
   `data-tipe="tanding"` (`:46`); seni uses
   `{{ pesilat.kategoriSeni.nama }}` (`seni.edge:42`); official uses
   `officialList` (`official.edge:33`) and `{{ pesilat.jabatan.nama }}` (`:38`).
3. **Screen endpoints (landed, one per screen):**
   - `GET /api/v2/screens/peserta-tanding` (`shared/peserta.ts:28`) →
     `getPesilatTandingList(activeId)`, loader
     `src/api/screens/peserta.ts:112-125`;
   - `GET /api/v2/screens/peserta-seni` (`:29`) → `getPesilatSeniList(activeId)`,
     loader `:127-140`;
   - `GET /api/v2/screens/peserta-official` (`:30`) → `getOfficialList(activeId)`,
     loader `:142-162`.
   Each returns `{ tournament: TournamentRow|null, pesilatList }` /
   `{ tournament, officialList }`, projecting `id,nama` plus the
   `kelas`/`kontingen`/`kategoriSeni`/`jabatan` refs (`optionList`,
   `src/api/screens/peserta.ts`). Domain sources: `src/domain/peserta.ts:80-108`.
4. **Mutations:** delete only. Hidden `data-id`/`data-tipe`/`data-url` on the
   button (`tanding.edge:46`); AJAX posts `{_csrf, type:<data-tipe>, id}` to
   `POST /peserta/delete/:type` (`src/routes/manifest.ts:49`); handler reads
   `id`+`type` from the body (`admin.ts:330-340`) and answers **302** to
   `/peserta/tanding`, `/peserta/seni` or `/peserta/official` by type. Create
   links: `Tambah Pesilat` → `/peserta/create/tanding|seni|official`, `Tambah
   Pesilat Massal` → `/peserta/create-group/tanding` or `/peserta/create-group-seni`
   (`tanding.edge:17-22`, `seni.edge:17-22`, `official.edge:16`).
5. **Tables:** all three use `table.table.datatables-kategori.table-full-width`
   (`tanding.edge:27`, `seni.edge:27`, `official.edge:22`) →
   DT `{responsive:true, lengthChange:false}` (`digisilat-admin.js:21-27`).
   Columns in order:
   - Tanding: `No` (5%) / `Nama` (40%) / `Kelas` (20%) / `Kontingen` (20%) / actions (15%);
   - Seni: `No` (5%) / `Nama` (40%) / `Kategori` (20%) / `Kontingen` (20%) / actions (15%);
   - Official: `No` (5%) / `Nama` (40%) / `Kontingen` (20%) / `Jabatan` (20%) / actions (15%).
   Actions: `a.btn.btn-sm.btn-info` (`fas fa-edit`) to the edit page, and
   `button.btn.btn-sm.btn-danger.js-peserta-delete` (`fas fa-trash`) with
   `data-id`, `data-tipe`, `data-url`.
6. **jQuery/vex replaced:** `.js-peserta-delete` confirm
   `vex.dialog.confirm({yesText:'Yes', message:'Yakin ingin menghapus data ?'})`,
   then `$.ajax POST {type: data-tipe, id, _csrf}` and `location.reload()`
   (`digisilat-admin.js:193-216,223`). No select2 on these pages.
7. **CSS/ids/quirks:** `#`-less hooks are `js-peserta-delete`, `js-kategori*` not
   used here; keep `table-full-width`, `card`, `float-end` header buttons, icon-only
   buttons (no aria-label; keep if visual parity is strict, consider adding
   labels as an a11y improvement if signed off). The relation chains are
   **unguarded** in Edge: `{{ pesilat.kelas.nama }}` prints the literal
   `undefined` when `kelas` is null (member-chain semantics, audit 06 §2.3). The
   rewrite's relations are nullable; React should render `kelas?.nama ?? ''`
   (decision: this removes the `undefined` text — flag if byte parity matters;
   it is a visual fix, not a data change).
8. **Edge cases:** empty list → empty table (no message); no active tournament →
   302 `/tournament`; CSRF 403 HTML; `delete` with an unknown id **500s** (the
   handler throws, `admin.ts:334-335`); flash never renders; official has no
   sidebar link (audit 01 §11) but remains reachable by URL.

### 5.2 `/peserta/create/:type` — dynamic form

1. **URL/handler/view:** `GET /peserta/create/:type` → `PesertaController.create`
   (`manifest.ts:45`) → `admin.ts:261-273` → `peserta/create.edge`.
2. **Data:** `type` (`'tanding'|'seni'|'official'`, from the path),
   `kontingenList`, `kelasList`, `seniList`, `jabatanList` — each
   `KategoriRow[]` from `getKategoriListByType('KONTINGEN'|'KELAS'|'SENI'|'JABATAN')`
   (`admin.ts:266-272`, domain `src/domain/kategori.ts:74-93`). Usage:
   `@if(type == 'tanding')` (`create.edge:27`), `@elseif(type == 'seni')` (`:37`),
   `@else` (`:47`), `@each(kelas in kelasList)` (`:33`), `@each(seni in seniList)`
   (`:43`), `@each(jabatan in jabatanList)` (`:53`),
   `@each(kontingen in kontingenList)` (`:62`), and the hidden body field
   `<input type="hidden" name="type" value="{{type}}">` (`:19`).
3. **Screen endpoint:** `GET /api/v2/screens/peserta-form?type=<type>` —
   **landed** (`PESERTA_FORM_SCREEN_PATH`, `shared/peserta.ts:33`; loader
   `src/api/screens/peserta.ts:185-224`). It validates `type` against
   `['tanding','seni','official']` (else `BAD_REQUEST` 400), calls
   `getKategoriListByType` for the four types and returns
   `{ tournament: Tournament|null, type, kontingenList, kelasList, seniList,
   jabatanList, pesilat: null }`. With no active tournament it returns
   `tournament: null` and empty option lists (the screen redirects to
   `/tournament`).
4. **Form:** `POST {{ route('PesertaController.save', {type}) }}` (`:17`) =
   `/peserta/save/:type`; `csrfField()` (`:18`); hidden `type` (`:19`).

   | name | type | shown when | required | first option |
   |---|---|---|---|---|
   | `nama` | text `#nama` | always | yes | placeholder `Nama Peserta` |
   | `kelas` | select | `type == 'tanding'` | no attribute | `<option selected="">Pilih Kelas</option>` (`:31`) |
   | `kategoriSeni` | select | `type == 'seni'` | no attribute | `Pilih Kategori Seni` (`:41`) |
   | `jabatan` | select | else (official) | no attribute | `Pilih Jabatan` (`:51`) |
   | `kontingen` | select | always | no attribute | `Pilih Kontingen` (`:61`) |
   | `_csrf` | hidden | always | – | token |

   Submit **Simpan** (`:68`). Handler: `type` is read from the **body**, not the
   path (`admin.ts:298-312`); `ctx.only(['id', ...typeProps])` with props from
   `pesertaTypeProps` (`src/domain/peserta.ts:58-73`); inserts via `createPeserta`
   then **302** to the list for that type.
5. **Table:** none.
6. **jQuery:** none (plain selects; the legacy page never applied select2).
7. **CSS/quirks:** `input#nama` full-width `col-md-12`; the two selects are
   `col-md-6`; the first option has **no `value`** (submits `''`); the legacy
   form browser-required only `nama`. Keep the option order as returned (id
   ascending, `listKelas`/`listKontingen`/`listKategoriSeni`/`listJabatan`,
   `src/db/repos.ts:165-167,202-209,240-247,286-288`).
8. **Edge cases:** `ConvertEmptyStringsToNull` turns `''` into `null`
   (`src/http/README.md` body contract), so an unselected `kelas`/`kategoriSeni`/
   `jabatan`/`kontingen` on tanding/seni/official becomes `null` → NOT NULL
   foreign key violation → **500** (`src/domain/peserta.ts:142-179`). The legacy
   page had the same gap; React should mark the selects required (documented
   improvement) or leave them unvalidated for parity. Unknown `type` (path and
   body disagree) falls into the official branch (`src/domain/peserta.ts:170-178`).

### 5.3 `/peserta/edit/:type/:id` — dynamic form with current values

1. **URL/handler/view:** `GET /peserta/edit/:type/:id` → `PesertaController.edit`
   (`manifest.ts:46`) → `admin.ts:275-292` → `peserta/edit.edge`. Missing row →
   **404** (`admin.ts:282-284`; legacy 500, plan §6 deviation 7).
2. **Data:** `pesilat` (`Pesilat|PesilatSeni|Official`), the same four lists,
   `type`. Usage: hidden `id` (`edit.edge:19`), hidden `type` (`:20`),
   `{{pesilat.nama}}` (`:24`), and per-option selection:
   `{{ kelas.id == pesilat.kelas_id ? 'selected' : '' }}` (`:34`),
   `{{ seni.id == pesilat.kategori_seni_id ? 'selected' : '' }}` (`:44`),
   `{{ jabatan.id == pesilat.jabatan_id ? 'selected' : '' }}` (`:54`),
   `{{ kontingen.id == pesilat.kontingen_id ? 'selected' : '' }}` (`:64`).
3. **Screen endpoint:** `GET /api/v2/screens/peserta-form?type=<type>&id=<id>` —
   same **landed** endpoint as §5.2. When `id` is present the loader calls
   `findPeserta(type, id)` (`src/domain/peserta.ts:117`) and fills `pesilat`
   (flattened `PesertaEditRow` carrying `kelas_id`/`kategori_seni_id`/
   `jabatan_id`/`kontingen_id`); a missing row → `NOT_FOUND` (404), invalid
   `type` → 400.
4. **Form:** `POST {{ route('PesertaController.update', {type}) }}` (`:17`) +
   `csrfField()` (`:18`) + hidden `id` (`:19`) + hidden `type` (`:20`); same
   controls as create but prefilled (nama value, `selected` options). POST
   `/peserta/update/:type` → `updatePeserta` (`admin.ts:314-328`) → **302** to the
   list for that type. A missing row **throws** (legacy 500, `admin.ts:321-323`).
5. **Table:** none. 6. **jQuery:** none.
7. **CSS/quirks:** the first `<option selected="">` stays selected even when a
   matching real option also has `selected` (audit 06 §3.3) — the browser picks
   the last `selected` in DOM order; React should render a controlled value so the
   real id wins (visual/DOM difference is tolerated; behaviour is the same in
   practice). Heading `Formulir Peserta`, `input#nama`, `col-md-6` selects.
8. **Edge cases:** unknown id at render → 404 page, not a blank form; unknown id
   at submit → 500; CSRF 403; no active tournament → 302 `/tournament`.

### 5.4 `/peserta/create-group/:type` — bulk add (tanding rows)

1. **URL/handler/view:** `GET /peserta/create-group/:type` →
   `PesertaController.createGroup` (`manifest.ts:50`) → `admin.ts:346-358` →
   `peserta/create-group-tanding.edge` (**always this view**, even for
   `type=seni`; the UI only links `type=tanding`, `peserta/tanding.edge:20`).
2. **Data:** `type` (path), `kelasList` (`getKelasList`), `kontingenList`
   (`getKontingenList`) — `src/domain/kategori.ts:96-102`;
   `admin.ts:352-357`. Usage: hidden `type` (`create-group-tanding.edge:16`),
   `@each(kontingen in kontingenList)` (`:22`), `@each(kelas in kelasList)`
   (`:37`). The Mustache row template lives in the layout include
   (`partials/mustache.edge:1-17`) and is populated from the same `kelasList`
   local; its options are `@each(kelas in kelasList)` (`:11-13`).
3. **Screen endpoint:** `GET /api/v2/screens/peserta-group-form?type=tanding` —
   **landed** (`PESERTA_GROUP_FORM_SCREEN_PATH`, `shared/peserta.ts:36`; loader
   `src/api/screens/peserta.ts:226-257`). Returns
   `{ tournament: Tournament|null, type:'tanding', kontingenList, kelasList }`;
   any type other than `tanding`/`seni` → `BAD_REQUEST` (400). The same endpoint
   with `type=seni` serves §5.5.
4. **Form:** `POST {{ route('PesertaController.saveGroup', {type}) }}`
   (`:14`) = `/peserta/save-group/:type`; `csrfField()` (`:15`); hidden `type`
   (`:16`). Fields:

   | name | type | notes |
   |---|---|---|
   | `kontingen` | select | first option `value=""` **Pilih Kontingen** (`:21`) |
   | `nama` | text `#nama` required | starter row (`:31`); repeated per added row |
   | `kelas` | select | starter row (`:35-40`), first `selected value=""`; repeated per added row |
   | `type` | hidden | path `type` |
   | `_csrf` | hidden | token |

   The submit button is **outside** the form (`:47`), so AJAX is not used: the
   JS calls `form.submit()`. Handler: `type` from the **path**, `ctx.only(['kontingen','nama','kelas'])`,
   `savePesertaGroup` (`src/domain/peserta.ts:264-295`) → **302
   `/peserta/tanding`**; unknown/blank kontingen → 302 back to
   `/peserta/create-group/:type` (`admin.ts:360-378`; missing `return` bug fixed).
   Repeated `nama`/`kelas` fields arrive as arrays (`src/http/README.md` body
   contract; `FormValue` in `src/domain/peserta.ts:340-346`); empty `kelas`
   entries are skipped instead of binding `''` to an INTEGER FK.
5. **Table:** none.
6. **jQuery replaced:** `.js-peserta-add-group-item` click → Mustache-render
   `#template-peserta-tanding-massal` and append it to
   `$(this).closest('div').find('form')` (`digisilat-admin.js:827-831`);
   `.js-peserta-add-group-submit` click → `$(this).closest('div').find('form').submit()`
   (`:839-841`). React: `useState<Row[]>`, "Tambah" appends a row, "Simpan"
   submits the single form with repeated field names (`FormData.append` per row)
   — no Mustache.
7. **CSS/ids/quirks:** keep the card/`col-md-4`/`col-md-6` layout; the cloned row
   duplicates `id="nama"` (harmless; audit 06 §3.3) — in React use no ids or
   unique ids; the **outside** submit button depends on DOM proximity in legacy —
   in React it can simply be `type="submit" form="peserta-group-form"` or inside
   the same form. `button.btn.btn-sm.btn-dark` **Tambah**; `button.btn.btn-primary
   .float-end` **Simpan**.
8. **Edge cases:** no active tournament → 302 `/tournament`; unknown kontingen →
   redirect back to the group page (no flash/message); rows with empty `kelas`
   are silently skipped; `nama` is `NOT NULL` → blank name 500s; CSRF 403 HTML;
   `type` in the body is ignored by this handler (path wins) but must still be
   sent for parity.

### 5.5 `/peserta/create-group-seni` — bulk add (seni rows)

1. **URL/handler/view:** `GET /peserta/create-group-seni` →
   `PesertaController.createSeniGroup` (`manifest.ts:52`) → `admin.ts:380-392` →
   `peserta/create-group-seni.edge`. No `:type` path param: `ctx.params.type` is
   `undefined` and the hidden input renders empty (`admin.ts:386-391`).
2. **Data:** `type` (undefined), `kategoriList` = SENI categories
   (`getKategoriListByType('SENI', …)`), `kontingenList`. Usage:
   `@each(kontingen in kontingenList)` (`:22`), `@each(kategori in kategoriList)`
   (`:37`); Mustache template `#template-peserta-seni-massal`
   (`partials/mustache.edge:19-35`) uses `@each(kategori in kategoriList)` (`:29-31`).
3. **Screen endpoint:** `GET /api/v2/screens/peserta-group-form?type=seni` —
   **landed**; returns `{ tournament: Tournament|null, type:null,
   kontingenList, kategoriList }` (`type` is `null` on purpose to mirror the
   empty hidden field, §5.4).
4. **Form:** `POST {{ route('PesertaController.saveSeniGroup') }}` (`:14`) =
   `/peserta/save-group-seni`; `csrfField()` (`:15`); hidden `type` (`:16`);
   `kontingen` select (`:20-26`); `nama` text required (`:31`); `kategori` select
   (`:35-40`, first `selected value=""`); submit outside the form (`:47`).
   Handler `ctx.only(['kontingen','nama','kategori'])` +
   `savePesertaSeniGroup` (`src/domain/peserta.ts:302-334`) → **302
   `/peserta/seni`**; unknown kontingen → 302 back to `/peserta/create-group-seni`
   (`admin.ts:394-409`).
5. **Table:** none.
6. **jQuery replaced:** `.js-peserta-seni-add-group-item` clones
   `#template-peserta-seni-massal` (`digisilat-admin.js:833-837`); the same
   `.js-peserta-add-group-submit` submits (`:839-841`). React: dynamic rows +
   repeated `nama`/`kategori`.
7. **CSS/quirks:** same layout as §5.4; select name is **`kategori`** (not
   `kelas`), label `Kategori Seni`; empty hidden `type`.
8. **Edge cases:** unknown kontingen redirects back; empty `kategori` rows are
   skipped; nonexistent `kategori` ids are skipped (`src/domain/peserta.ts:315-333`);
   no active tournament → 302 `/tournament`; CSRF 403.

---

## 6. Undian

### 6.1 `/undian/tanding` — draw + bracket

1. **URL/handler/view:** `GET /undian/tanding` → `UndianController.tanding`
   (`manifest.ts:54`) → `src/http/handlers/undian.ts:26-31` →
   `undian/tanding.edge`; no active tournament → 302 `/tournament`.
2. **Data:** three render branches (`src/domain/undian.ts:307-366`):
   - no `kelas` query: `{ kelasList }` only (`undian.ts:322-324`);
   - `kelas` selected: `{ kelasList, kelas, pesilatList, undian:null,
     pesilatNamaList, jumlahPeserta }` (no `templateBagan`);
   - draw exists: adds `templateBagan` (raw `settings` text) and per-athlete
     `nomor_undian` (number or `'-'`, `undian.ts:354-364`).

   Usage: `@each(k in kelasList)` (`:21`),
   `{{ k.id == kelas ? 'selected' : '' }}` (`:22`),
   `@if(undian.is_locked == true)` (`:26`), `@if(pesilatList.length > 0)` (`:35`),
   `@if(undian)` export (`:41`), `@if(undian != null && undian.is_locked != true)`
   (`:44`), `data-kategori="{{ kelas }}"` (`:47`),
   `data-peserta-undian="{{ pesilatNamaList.join(',') }}"` (`:49`),
   `@each(pesilat in pesilatList)` (`:69`), `@set('nomorUndian', …)` (`:70`),
   `data-nama="{{ pesilat.nama }}"` / `data-nama-kontingen` /
   `data-kontingen="{{ pesilat.kontingen.id }}"` /
   `data-nomor-undian="{{ nomorUndian }}"` (`:71`),
   `<input type="hidden" name="jumlah_peserta" value='{{ jumlahPeserta }}'>` (`:84`),
   `<input type="hidden" name="template_bagan" value='{{{ templateBagan }}}'>` (`:85`),
   `.js-bracket-wrapper` (`:91`), `.js-download-form` (`:98-100`).
3. **Screen endpoint:** `GET /api/v2/screens/undian-tanding?kelas=<id>` —
   **landed** (`UNDIAN_TANDING_SCREEN_PATH`, `shared/undian.ts:29`; loader
   `src/api/screens/undian.ts:65-93`). Calls
   `getUndianTandingPage(tournament.id, kelasQuery)` (`src/domain/undian.ts:316`).
   DTO = the page locals projected: `tournament:{id,nama}`, `kelasList:[{id,
   nama}]`, optional `kelas`, `pesilatList` (rows `id,nama,nomor_undian` (number
   or `'-'`), `kelas:{id,nama}|null`, `kontingen:{id,nama}|null`), optional
   `undian` (`{id,type,tournament_id,kelas_id,kategori_seni_id,draw_count,
   is_locked}`), `pesilatNamaList`, `jumlahPeserta`, and `templateBagan`
   (`string|null`, raw setting text). Optional fields are **omitted** when the
   domain did not set them, so React distinguishes "no class selected" (no
   `pesilatList`) from "class selected, zero athletes" (`pesilatList: []`) — see
   the branch rule in `src/api/screens/undian.ts:1-12,57-93`.
4. **Mutations/fields (no static form besides the filter/content):**
   - filter: `<form>` with no action (`:15`); `select[name=kelas].form-control
     .js-select2.js-auto-submit[data-placeholder="Pilih Kelas"]` (`:19`), first
     `<option></option>`, options `value=k.id` selected when `k.id == kelas`;
     auto-submits the form on change (a `GET` to the same URL + `?kelas=`).
   - draw: `button.btn.btn-primary.js-undian-undi` with `data-kategori`,
     `data-type="tanding"`, `data-peserta-undian`, `data-url=…/undian/undi` (`:46-52`);
     `POST /undian/undi` `{_csrf, kategori, type:'tanding'}` → handler
     **302 `/undian/tanding`** (always tanding — for seni too, `undian.ts:61-63`);
     the client reloads in place.
   - lock: `a.btn.btn-danger` → `GET /undian/lock?tipe=tanding&id=<undian.id>`
     (`:45`, hand-built query string) → 302 `/undian/tanding?kelas=<kelas_id>`
     (`src/http/handlers/undian.ts:96-115`). No confirm.
   - export: `button.btn.btn-success.js-undian-export-to-excel` with
     `data-undian="{{undian.id}}"` and `data-url=…/undian/export` (`:42`);
     `POST /undian/export` `{_csrf, id}` → JSON `{filename}`, then the client
     submits the hidden `GET /file/download` form with `filename` (`:98-100`).
     Missing bracket sheet → **empty 200** (`undian.ts:82-87`) and the client
     does nothing.
5. **Table:** `table.table.datatables-undian.table-full-width` (`:58`) → DT
   `{responsive:true, lengthChange:false, pageLength:50}` (`digisilat-admin.js:29-36`).
   Columns in order: `No` (5%) / `Nama` (40%) / `Kelas` (20%) / `Kontingen` (20%) /
   `Nomor Undian` (15%). Cell rendering: row number; `pesilat.nama`;
   `pesilat.kelas.nama`; `pesilat.kontingen.nama`; `nomorUndian` (`'-'` when null
   via `@set`). Rows carry `class="js-data-peserta"` and the four `data-*` values
   used by the bracket.
6. **jQuery/vex/select2 replaced:**
   - `select2()` on `.js-select2` (`:10`) and auto-submit on change (`:12-14`);
   - draw dialog (`:243-289`): `vex.dialog.open({buttons:[YES 'Draw'],
     contentClassName:'vex-undian-wrapper ', unsafeMessage:'<div class="undian-box
     wrapper text-center"><div class="undian-box text-center btn btn-success
     undian-nama">Undi</div></div>', callback: doUndian(dataUndian),
     afterOpen: slot-machine setInterval(40ms) toggling a random name})`.
     `doUndian` posts `{kategori,_csrf,type}` and reloads (`:243-252`).
     Quirk: the callback **ignores the dialog result**, so closing the dialog by
     overlay/ESC still triggers the draw; there is no No button. React: a modal
     with one **Draw** action, same animation (`undian-box`, `undian-nama`
     classes, `public/css/digisilat-admin.css:12-20,36-39`), and draw only on
     that action.
   - note the dialog's `data-peserta-undian` is `names.join(',')`: a name
     containing a comma splits into two animation entries (cosmetic only);
     `doUndian` returns false when `url`/`kategori` are missing.
   - bracket (`:312-377`): read `jumlah_peserta` + `template_bagan`; `JSON.parse`;
     `brackets.brackets[jumlahPeserta].data.teams`; `replaceBracketData` maps
     labels containing `"Undian"` to `"<nama> | <namaKontingen>"` using each
     `.js-data-peserta[data-nomor-undian]`; append
     `<div><div class="js-bracket"></div></div>` to `.js-bracket-wrapper` and call
     `.bracket({init, teamWidth:300})`. React: fetch/replace with a React bracket
     component (`docs/REACT_FULL_MIGRATION.md:47-49`), same mapping and
     `teamWidth:300`.
   - export (`:780-808`): `swal({title:'Exporting...', allowOutsideClick:false,
     onBeforeOpen:()=>swal.showLoading(), buttons:false})`; on done close, and if
     `data.filename` set the hidden form + submit; on fail close. React: button
     with loading state, POST, then `window.location.assign('/file/download?filename='+encodeURIComponent(filename))`
     (or a hidden form).
7. **CSS/ids/quirks:** `.js-bracket-wrapper`, `.js-data-peserta`,
   `.js-undian-undi`, `.js-undian-export-to-excel`, `.js-download-form`,
   `.js-select2`, `.js-auto-submit`, `.undian-box*`, `.undian-nama`,
   `.dialog-undian` are the visible/JS contract (admin CSS lines above).
   `{{{ templateBagan }}}` is the **only raw output** in the app
   (`docs/audit/06-ui-views.md:25,144`) and sits in a single-quoted `value='…'`
   attribute — a `templateBagan` containing `'` breaks the markup. Keep it as a
   JSON string serialized safely (React can embed it as a `data-`/prop instead;
   the bracket renderer needs the parsed object, not the raw text).
8. **Edge cases:** no `kelas` → selector card only; `kelas` with no athletes →
   selector card only (the whole table/bracket block is inside
   `@if(pesilatList.length > 0)`); athletes but **no `undian` row** → table shows
   `-` numbers and **no Undi/Kunci/Export buttons** (legacy quirk — the first
   draw requires a pre-existing `undian` row; decide whether to show Undi whenever
   the list is non-empty, documented behaviour change); locked draw → label
   **Undian Dikunci**, no Undi/Kunci; no CSRF on the lock GET (same-origin guard
   only); draw for a locked draw is a no-op (`src/domain/undian.ts:147-155`);
   `template_bagan` missing setting or missing bracket size → JS crash
   (`bracketData` undefined) — the React bracket should show an inline error;
   export with no bracket sheet silently does nothing; `/file/download` is
   hardened to the two allowed roots (`src/http/handlers/undian.ts:117-126`).

### 6.2 `/undian/seni` — draw

1. **URL/handler/view:** `GET /undian/seni` → `UndianController.seni`
   (`manifest.ts:55`) → `src/http/handlers/undian.ts:33-38` → `undian/seni.edge`.
2. **Data:** `getUndianSeniPage` (`src/domain/undian.ts:369-421`):
   `kategoriSeniList`, `kategori`, `pesilatList` (rows with
   `kategoriSeni`/`kontingen`/`nomor_undian`), `undian`, `pesilatNamaList`,
   `jumlahPeserta`, and `templateBagan` when a draw exists (the view **does not
   use** `templateBagan` — there is no bracket on this page). Usage:
   `@each(k in kategoriSeniList)` (`:22`), `{{ k.id == kategori ? 'selected' : '' }}`
   (`:23`), `@if(undian.is_locked == true)` (`:27`),
   `@if(pesilatList.length > 0)` (`:36`),
   `@if(undian != null && undian.is_locked != true)` (`:42`),
   `data-kategori="{{ kategori }}"` (`:45`), `data-type="seni"` (`:46`),
   `data-peserta-undian="{{ pesilatNamaList.join(',') }}"` (`:47`),
   `@each(pesilat in pesilatList)` (`:67`), `@set('nomorUndian', …)` (`:68`),
   row data attrs (`:69`).
3. **Screen endpoint:** `GET /api/v2/screens/undian-seni?kategori=<id>` —
   **landed** (`UNDIAN_SENI_SCREEN_PATH`, `shared/undian.ts:32`; loader
   `src/api/screens/undian.ts:95-133`). Calls
   `getUndianSeniPage(tournament.id, kategoriQuery)` (`src/domain/undian.ts:369`)
   and mirrors §6.1's optional-field projection; `pesilatList` rows are
   `id,nama` (nullable), `nomor_undian` (number or `'-'`),
   `kategoriSeni:{id,nama,jenis}|null`, `kontingen:{id,nama}|null`.
4. **Mutations/fields:** filter form with
   `select[name=kategori].form-control.js-select2.js-auto-submit`
   (`:20`), empty first option, options `value=k.id`; draw
   `button.btn.btn-primary.js-undian-undi` with `data-kategori="{{kategori}}"`,
   `data-type="seni"`, `data-peserta-undian`, `data-url` (`:44-50`); lock
   `a.btn.btn-danger` → `GET /undian/lock?tipe=seni&id=<id>` (`:43`); **no export
   button** on this page. POST payload `{_csrf, kategori, type:'seni'}`; handler
   still **302 `/undian/tanding`** (`undian.ts:61-63`) but the client reloads in
   place, so the redirect target is invisible.
5. **Table:** `table.table.datatables-kategori.table-full-width` (`:56`) — note
   the class is **not** `datatables-undian`, so it gets the generic config
   (`{responsive:true, lengthChange:false}`, `digisilat-admin.js:21-27`), **not**
   `pageLength:50`. Columns: `No` (5%) / `Nama` (40%) / `Kategori` (20%) /
   `Kontingen` (20%) / `Nomor Undian` (15%); cells
   `pesilat.kategoriSeni.nama`, `pesilat.kontingen.nama`, `nomorUndian`.
6. **jQuery/vex/select2 replaced:** same select2/auto-submit and the same draw
   dialog/slot machine as §6.1 (`digisilat-admin.js:243-289`), just with
   `type:'seni'`. No bracket init, no export.
7. **CSS/ids/quirks:** row attrs are `data-nama`, `data-kontingen`,
   `data-nomor-undian` — **no `data-nama-kontingen`** on this page (the draw
   animation only needs the names list). Keep `.js-data-peserta`,
   `.js-undian-undi`, `.js-select2`, `.js-auto-submit`, `.datatables-kategori`.
8. **Edge cases:** identical branch/guards to §6.1 minus the bracket; athletes
   without an `undian` row again render no actions; locked → label only;
   `kategori` non-numeric matches nothing (`undian.ts:301-305`); no CSRF on lock
   GET; empty list hides the table card.

### 6.3 `/undian/bagan` — bracket gallery

1. **URL/handler/view:** `GET /undian/bagan` → `UndianController.bagan`
   (`manifest.ts:56`) → `src/http/handlers/undian.ts:66-70` → `undian/bagan.edge`;
   requires an active tournament (302 `/tournament` otherwise).
2. **Data:** `templateBagan` = `getSetting('TEMPLATE_BAGAN')` (`undian.ts:68`);
   usage `value='{{ templateBagan }}'` — **escaped** here (`bagan.edge:19`), unlike
   §6.1. The hidden input is **unused by the JS**: `initContohBagan` fetches the
   static `/template-bagan.json` with an XHR and iterates `i = 2..50`
   (`digisilat-admin.js:379-422`).
3. **Screen endpoint:** `GET /api/v2/screens/undian-bagan` — **landed**
   (`UNDIAN_BAGAN_SCREEN_PATH`, `shared/undian.ts:35`; loader
   `src/api/screens/undian.ts:135-142`). Returns
   `{ tournament:{id,nama}, templateBagan:string|null }`. The React
   gallery can either reuse `templateBagan` or (as legacy actually does) fetch the
   static `/template-bagan.json`; keeping both means the response is truthful.
4. **Form/mutations:** none. The page is read-only.
5. **Table:** none; the gallery renders 49 bracket widgets, each labelled
   `.js-bracket-name` with text `Bracket <n> : ` and
   `.bracket({init: brackets.brackets[n].data, teamWidth:200})` (`:391-417`).
6. **jQuery replaced:** raw `XMLHttpRequest` + `jquery.bracket`
   (`:379-422`). React: fetch the static JSON once, render one bracket per size
   2..50 (lazy/virtualised if needed), `teamWidth:200`; no Edge data needed except
   the setting (parity).
7. **CSS/ids/quirks:** `.js-contoh-bagan` mount (`bagan.edge:25`), each item
   `<div><div class="row mb-1 mt-1 js-bracket-name" style="width:100%"></div>
   <div class="js-bracket"></div></div>`; heading **Contoh Bagan** with breadcrumb
   (`:7-17`). No UI link points here (audit 01 §11) — reachable by URL.
8. **Edge cases:** no active tournament → 302 `/tournament`; missing
   `/template-bagan.json` → gallery empty (XHR only calls back on 200); a missing
   size entry is skipped (`if (bracketData)`, `:409-414`); no CSRF/forms.

---

## 7. Jadwal

### 7.1 `/pertandingan/jadwal/tanding` — schedule + venues

1. **URL/handler/view:** `GET /pertandingan/jadwal/tanding` →
   `JadwalTandingController.jadwalTanding` (`manifest.ts:61`) →
   `src/http/handlers/jadwal-tanding.ts:58-63` → `jadwal/tanding.edge`; no active
   tournament → 302 `/tournament`.
2. **Data:** locals `{ kelasList, kelas, rondePertandinganList, gelanggangMap }`
   from `getJadwalTandingPage(active, {kelas})` (`src/domain/jadwal-tanding.ts:419-457`);
   the view also reads the **layout/global** `activeTournament.jumlah_gelanggang`
   (`jadwal/tanding.edge:108-120`). Shapes:
   `kelas: string|null`, `rondePertandinganList: {ronde: number,
   pertandinganList: PertandinganListItem[]}[]`,
   `gelanggangMap: Record<'1'..'n', PertandinganListItem[]>`. Usage:
   `@each(k in kelasList)` (`:18`), `{{ k.id == kelas ? 'selected' : '' }}` (`:19`),
   `@if(kelas && kelas != "all")` (`:27`),
   `data-kelas="{{kelas}}"` (`:30`), `@each(rp in rondePertandinganList)` (`:36`),
   `Ronde {{rp.ronde}}` (`:39`), `@each(pertandingan in rp.pertandinganList)` (`:58`),
   `@if(pertandingan.merah && pertandingan.biru)` (`:59`),
   `{{ pertandingan.nomor_partai ? … : "-" }}` (`:61`),
   `{{ pertandingan.nomor_gelanggang ? … : "-" }}` (`:62`),
   `{{ pertandingan.kelas.nama}}` (`:63`), merah/biru name+kontingen or `BYE`
   (`:64-77`), `{{ pertandingan.jenis }}` (`:78`), `{{ pertandingan.status.value }}`
   (`:79`), `{{ pertandingan.pemenang ? … : '-' }}` (`:80`),
   `{{ pertandingan.alasan_kemenangan ? … : '-' }}` (`:81`),
   `@if(pertandingan.status.name == 'BELUM_DIMULAI')` (`:83`),
   `@if(activeTournament.jumlah_gelanggang > 0)` (`:108`),
   hidden `jumlah_gelanggang` (`:109`),
   `{{ activeTournament.jumlah_gelanggang }}` (`:113`),
   `@each(nomor_gelanggang in range(activeTournament.jumlah_gelanggang))` (`:120`),
   `@set('gelanggangList', gelanggangMap[$loop.index + 1])` (`:121`),
   `@set('nomorGelanggang', $loop.index + 1)` (`:122`),
   `@each(pertandingan in gelanggangList)` (`:150`),
   `@if(pertandingan.merah)` / `@if(pertandingan.biru)` (`:155,162`),
   `@if(pertandingan.status.name == 'BELUM_DIMULAI')` … `@elseif(… 'BERJALAN')`
   (`:171-174`), setup form (`:190-208`).
3. **Screen endpoint:** `GET /api/v2/screens/jadwal-tanding?kelas=<all|id>` —
   **landed** (`JADWAL_TANDING_SCREEN_PATH`, `shared/jadwal.ts:32,104-150`;
   loader `src/api/screens/jadwal.ts:116-142`). Loader resolves the active
   tournament (404 when absent, `src/api/screens/jadwal.ts:50-56`), calls
   `getJadwalTandingPage(active, {kelas})` and projects. DTO:
   `{ tournament: {id,nama,jumlah_gelanggang,jumlah_pool,jadwal_generated,
   jadwal_seni_generated}, kelasList:[{id,nama}], kelas: string|null,
   rondePertandinganList, gelanggangMap }`. Each match row projects
   `id,nomor_partai,nomor_gelanggang,kelas:{id,nama}|null,jenis,
   status:{name,value},pemenang,alasan_kemenangan,ronde,merah,biru` where
   `merah`/`biru` is `{id,nama,kontingen:{id,nama}|null}` | `{isBye:true}` |
   `null` (`tandingPesertaSchema`, `shared/jadwal.ts:85-100`). `data_pertandingan`
   is always null (`withoutData`) and must not be exposed.
4. **Mutations/fields:**
   - filter: `GET` form action `route('JadwalTandingController.jadwalTanding')`
     (`:12`) with `select[name=kelas].js-select2.js-auto-submit`, first
     `value="all"` **Seluruh Kelas** (`:16-21`); auto-submits on change.
   - venue count: `POST /pertandingan/jadwal/update-gelanggang`
     `{_csrf, jumlah_gelanggang}` (`:190-204`; option values `1..4`,
     `@each(n in [1,2,3,4])` `:198-200`) → 302 back; requires active tournament
     (`src/http/handlers/jadwal-tanding.ts:65-70`). Empty value is a no-op
     redirect (`src/domain/jadwal-tanding.ts:469-479`).
   - assign match: the **Atur** button (`data-url=…/update-partai`,
     `data-id`; `:84`) opens a dialog; `POST
     /pertandingan/jadwal/update-partai` `{_csrf,id,nomor_gelanggang,nomor_partai}`
     → 302 back (`jadwal-tanding.ts:72-82`; unknown id → 404).
   - start/stop: `POST /pertandingan/jadwal/mulai-pertandingan`
     `{_csrf,id,nomor_gelanggang,status}` (`:172,174`); `status` absent/empty for
     **Mulai**, `"BELUM_DIMULAI"` for **Hentikan Pertandingan**; redirects to the
     jadwal page (handler in `src/http/handlers/tanding.ts` — route
     `manifest.ts:85`; out of admin scope except the payload).
   - reset: `GET /pertandingan/jadwal/reset-gelanggang` (`:104`) → 302 back;
     GET-with-side-effect, same-origin guarded.
   - bracket preview: `POST /pertandingan/bracket-info` `{_csrf, kelas}`
     (`:30`; GET also allowed) → JSON, only `data.bracketData` consumed
     (`jadwal-tanding.ts:91-103`; response shape audit 01 §10.6).
   - prints: `GET /pertandingan/cetak-jadwal-tanding/all?kelas=` (`:114`) and
     `GET /pertandingan/cetak-jadwal-gelanggang?kelas=&nomor_gelanggang=`
     (`:132`) — keep as plain links/downloads; the SPA never renders them.
5. **Tables:**
   - round section: one `table.table.table-striped.datatables-pertandingan` per
     ronde (`:42`) → DT `{responsive:true, lengthChange:false, ordering:false}`
     (`digisilat-admin.js:38-45`); columns `Partai` (5%) / `Gelanggang` (5%) /
     `Kelas` / `Sudut Merah` / `Sudut Biru` / `Jenis` / `Status` / `Pemenang` /
     `Alasan Kemenangan` / action. Rows only when `merah && biru` (a feeder still
     unresolved or a phantom qualifier is omitted). Merah cell:
     `isBye` → `BYE`, else `nama (kontingen.nama)`. Action: **Atur** when
     `status.name == 'BELUM_DIMULAI'`, else literal `-`.
   - venue section: one `table.table.table-striped.datatables-kategori` per
     gelanggang (`:137`) → generic DT config; columns `No Partai` / `Kelas` /
     `Sudut Merah` / `Sudut Biru` / `Jenis` / `Status` / action. Cells use the
     same patterns (a **null** side prints `BYE` — `:155-166`; note this differs
     from the round table which requires both). Action: **Mulai**
     (`btn-sm btn-info`) when `BELUM_DIMULAI`, **Hentikan Pertandingan**
     (`btn-sm btn-danger`) when `BERJALAN`.
6. **jQuery/vex/select2/socket replaced:**
   - `select2()` + auto-submit (`:10-14`);
   - bracket preview `.js-bracket-info-wrapper` per element: POST
     `{_csrf,kelas}`, on `data.bracketData` call `.bracket({init, teamWidth:300})`
     (`:852-871`);
   - **Atur** dialog (`:480-533`): `vex.dialog.open({message:'Atur Nomor Partai
     dan Nomor Gelanggang'})` with inline `<style>` `.vex-custom-field-wrapper`,
     a text `nomor_partai` and a `select[name=nomor_gelanggang].js-select2`
     populated `1..<input[name=jumlah_gelanggang]>` as `Gelanggang i`; on submit
     POST `{_csrf,id,nomor_gelanggang,nomor_partai}` and reload. The hidden
     `jumlah_gelanggang` **only exists in the configured branch** — with 0 venues
     the dialog would offer no options (the Atur button is also only rendered for
     matches, so a schedule without venues is not visible in this branch).
   - start/stop (`:591-613`): direct handler serializes
     `{_csrf,id,nomor_gelanggang,status:data.status}` then reloads; if a socket
     exists and `data.aktif` is set it emits `refresh-pertandingan` first. On the
     jadwal page the buttons have **no `data-aktif`** (`:172,174`), so only the
     reload path runs; the socket is created only because the selector exists
     (`:442-458`, using the first match id) — the React admin screen can omit the
     socket entirely and just invalidate/reload.
   - sidebar CTA `.js-turnamen-generate-jadwal` → swal confirm then
     `window.location.href = data-url` (GET `/pertandingan/generate-jadwal`;
     `:466-478`).
7. **CSS/ids/quirks:** `.js-bracket-info-wrapper` (`data-kelas`, `data-url`),
   `.js-jadwal__atur-pertandingan`, `.js-gelanggang__mulai-pertandingan`,
   hidden `input[name=jumlah_gelanggang]`, `.js-select2`, `.js-auto-submit`,
   `datatables-pertandingan` vs `datatables-kategori`, cards/`h4 Ronde n`/`h4
   Gelanggang n`, `table-full-width` is not used here; wide tables rely on
   `style="width:100%"` (`:42,137`). The layout `range(n)` yields `0..n-1` —
   only `$loop.index + 1` is used (`:120-122`).
8. **Edge cases:** no active tournament → 302; `kelas=all`/absent → all classes;
   `kelas && kelas != "all"` shows the bracket preview (a non-numeric class id
   just yields no bracket — `getBracketInfo` 404 JSON); `jumlah_gelanggang` 0 →
   setup form instead of venue cards; empty schedule → empty round loop/render;
   rows without both sides silently omitted in the round tables; `pemenang`
   prints the raw enum (`MERAH`/`BIRU`/`-`); unknown match id on Atur → 404;
   CSRF 403 HTML; flash dead; the live "Luncurkan Gelanggang" links leave the SPA
   for `/tanding/gelanggang/:n` (live React later).

### 7.2 `/pertandingan/jadwal/seni` — appearance list + pools

1. **URL/handler/view:** `GET /pertandingan/jadwal/seni` →
   `JadwalSeniController.jadwalSeni` (`manifest.ts:75`) →
   `src/http/handlers/seni.ts:74-79` → `jadwal/seni.edge`; no active tournament →
   302 `/tournament`.
2. **Data:** locals `{ kategoriList, pertandinganList, kategori, poolMap }` from
   `buildJadwalSeniLocals(tournamentId, kategori)` (`src/domain/jadwal-seni.ts:291-323`);
   the view also reads `activeTournament.jumlah_pool` (`jadwal/seni.edge:85-97`).
   Usage: `@each(k in kategoriList)` (`:24`),
   `{{ k.id == kategori ? 'selected' : '' }}` (`:25`),
   `@each(pertandingan in pertandinganList)` (`:50`),
   `{{ pertandingan.nomor_pool ? … : "-" }}` (`:52`),
   `{{ pertandingan.kategori.nama }}` (`:53`), `{{ pertandingan.pesilat.nama }}`
   (`:54`), `{{ pertandingan.kontingen.nama }}` (`:55`),
   `{{ pertandingan.nomor_penampil ? … : "-" }}` (`:56`),
   `{{ pertandingan.status.value }}` (`:57`),
   `{{ pertandingan.skor_akhir ? … : "-" }}` (`:58`),
   `@if(pertandingan.status.name == 'BELUM_DIMULAI')` (`:60`),
   `@if(activeTournament.jumlah_pool > 0)` (`:85`), hidden `jumlah_pool` (`:86`),
   `@each(nomor_pool in range(activeTournament.jumlah_pool))` (`:97`),
   `@set('poolList', poolMap[$loop.index + 1])` (`:98`),
   `@set('nomorPool', $loop.index + 1)` (`:99`),
   `@each(pertandingan in poolList)` (`:125`), start/stop buttons (`:134-138`),
   setup form (`:153-171`).
3. **Screen endpoint:** `GET /api/v2/screens/jadwal-seni?kategori=<all|id>` —
   **landed** (`JADWAL_SENI_SCREEN_PATH`, `shared/jadwal.ts:33,152-190`; loader
   `src/api/screens/jadwal.ts:144-171`). It calls
   `buildJadwalSeniLocals(active.id, kategoriQuery)` and returns
   `{ tournament, kategoriList:[{id,nama,jenis}], pertandinganList, kategori:
   string|null, poolMap }` with `tournament.jumlah_pool`. Each row projects
   `id,nomor_pool,nomor_penampil,status,skor_akhir,kategori,pesilat,kontingen`
   (`seniPesilatRefSchema` allows `nama: null`).
4. **Mutations/fields:**
   - filter: `GET` form action `route('JadwalSeniController.jadwalSeni')` (`:18`),
     `select[name=kategori].js-select2.js-auto-submit[data-placeholder="Pilih
     Kategori"]` (`:22`), first `value="all"` **Seluruh Kategori** (`:23`),
     options selected when `k.id == kategori` (`:25`).
   - pool count: `POST /pertandingan/jadwal/update-pool` `{_csrf,jumlah_pool}`
     (`:153-167`; options `1..4` via `@each(n in [1,2,3,4])` `:161-163`) → 302
     back (`seni.ts:81-86`).
   - assign appearance: **Atur** `data-url=…/update-partai-seni`, `data-id`,
     `data-nomor-penampil` (`:61`); dialog → `POST
     /pertandingan/jadwal/update-partai-seni` `{_csrf,id,nomor_pool,nomor_penampil}`
     → 302 back (`seni.ts:88-97`).
   - start/stop: `POST /seni/jadwal/mulai-pertandingan`
     `{_csrf,id,nomor_pool,status}` (`:135,137`); `data-type` carries the seni
     discipline (`pertandingan.kategori.jenis`) but the handler ignores it and
     reads `id/nomor_pool/status` (`seni.ts:198-214`).
   - resets: `GET /pertandingan/jadwal/reset-penampil` (`:79`) and
     `GET /pertandingan/jadwal/reset-pool` (`:80`) → 302 back; GET-with-side-effect,
     same-origin guarded.
   - print: `GET /pertandingan/cetak-jadwal/all-pool?kategori=` (`:91`).
5. **Tables:**
   - main appearance table: `table.table.table-striped.datatables-pertandingan`
     (`:36`) → DT `{responsive:true, lengthChange:false, ordering:false}`;
     columns `Pool` (5%) / `Kategori` (5%) / `Nama` / `Kontingen` /
     `Nomor Penampil` / `Status` / `Nilai Akhir` / action. Cell rendering:
     `nomor_pool`/`nomor_penampil`/`skor_akhir` fall back to `-`; action **Atur**
     when `BELUM_DIMULAI`, else `-`.
   - per-pool table: `table.table.table-striped.datatables-kategori` (`:112`) →
     generic DT config; columns `Kategori` (5%) / `Nama` / `Kontingen` /
     `Nomor Penampil` / `Status` / `Nilai Akhir` / action; start/stop buttons as
     in §7.1 with `data-nomor-pool`.
6. **jQuery/vex/select2/socket replaced:**
   - select2/auto-submit (`:10-14`);
   - **Atur** dialog (`:535-589`): `message:'Atur Nomor Pool'`, a text
     `nomor_penampil` prefilled from `data-nomor-penampil`, and
     `select[name=nomor_pool].js-select2` populated `1..<input[name=jumlah_pool]>`
     as `Pool i`; POST `{_csrf,id,nomor_pool,nomor_penampil}` + reload.
   - start/stop (`:615-637`) posts `{_csrf,id,nomor_pool,status}` and reloads
     (socket emit is a no-op on this page — no `data-aktif`).
   - resets are plain links (no confirm).
7. **CSS/ids/quirks:** `.js-jadwal__atur-pertandingan-seni`,
   `.js-gelanggang__mulai-pertandingan-seni`, hidden `input[name=jumlah_pool]`,
   `.js-select2`, `.js-auto-submit`, both DataTables classes, cards per pool.
   **Known template bug:** the "Seluruh Kategori" option compares `kelas`
   (`{{kelas == 'all' ? 'selected' : ''}}`, `:23`) but this view's local is
   `kategori`, so the default option is never visually selected (Edge renders the
   undefined identifier as `''`); `k.id == kategori` still selects the chosen
   category. React should compare `kategori` (documented visual fix; the selected
   value is the same).
8. **Edge cases:** no active tournament → 302; `kategori` absent/`all` → all
   rows; `jumlah_pool` 0 → setup form; poolMap is `{}` when 0
   (`jadwal-seni.ts:314-320`); no rows → empty tables; unknown match id → the
   domain silently ignores (`updatePartaiSeni` no-op) and redirects — unlike
   tanding's 404 (`seni.ts:88-97`, `src/domain/jadwal-seni.ts`); seni recap route
   is 501; CSRF 403; flash dead.

---

## 8. Rekap

Both rekap pages are **plain Bootstrap tables**, not DataTables — keep them as
plain `<table>` in React. `react-data-table-component` cannot express
`rowspan="4"` / two-row `colspan` headers, and the legacy pages never initialised
DataTables (`public/js/digisilat-admin.js:16-45` has no selector for them).

### 8.1 `/pertandingan/rekap-juara` — winners per class

1. **URL/handler/view:** `GET /pertandingan/rekap-juara`
   (GET+POST, `manifest.ts:66-67`) → `JadwalTandingController.rekapJuara` →
   `src/http/handlers/jadwal-tanding.ts:105-124` → `rekap/rekap-juara.edge`.
2. **Data:** handler builds `kelasList = getKelasList(activeId)` (array of kelas
   **ids**, `src/domain/rekap.ts:133-143`), then for each id
   `getRekapJuara(kelasId, activeId)` → `{ kelas, rekapJuara }`; locals
   `{ kelasList, tournament_id, tournament, juaraList }` (`jadwal-tanding.ts:110-123`).
   Usage: `@each(juara in juaraList)` (`:22`),
   `{{juara.kelas.nama}}` (`:24`), `@set('juara1', juara.rekapJuara.juara1)`
   (`:26`), `{{juara1.pesilat.nama}}` / `{{juara1.pesilat.kontingen.nama}}`
   (`:28-29`), `juara2` (`:37-43`), `@set('juara3_1',
   juara.rekapJuara.juara3[0])` (`:47`) and `juara3[1]` (`:58`). The `juara3`
   array can be shorter than 2 → the `@if` renders `-` cells.
3. **Screen endpoint:** `GET /api/v2/screens/rekap-juara` — **landed**
   (`REKAP_JUARA_SCREEN_PATH`, `shared/jadwal.ts:35,223-253`; loader
   `src/api/screens/rekap.ts:87-113`). The loader mirrors the handler
   (`getKelasList` + `getRekapJuara`, 404 when no active tournament). DTO: `{ tournament, juaraList: [{kelas:{id,nama},
   juara1:{nama,kontingen}|null, juara2:…, juara3:[…, …]}] }`. The landed schema
   deliberately flattens `JuaraEntry.pesilat` to the two printable strings
   (`nama`, `kontingen.nama`) and makes `juara3` a fixed 2-tuple of nullable
   athletes — `{isBye:true}` never reaches the client, and the screen prints
   `-` for each null cell.
4. **Mutations/fields:** none. The POST registration exists only for legacy
   parity (`manifest.ts:67`); its body `kelas` is ignored (audit 01 §9 row 47).
5. **Table:** `table.table.table-bordered` (`:14`); header cells
   `Kelas` / `Juara` (5%) / `Nama` / `Kontingen` declared as bare `<th>` children
   of `<thead>` **without a `<tr>`** (`:15-20`) — browsers auto-insert it; React
   should emit a proper `<tr>` (tolerated DOM difference, audit 06 §6.2). Body:
   four rows per class, the first with `<td rowspan="4">{{juara.kelas.nama}}</td>`
   (`:24`), columns `Juara` (`1`,`2`,`3`,`3`), `Nama`, `Kontingen`; missing
   winners → `-` in both name and kontingen cells (`:30-33,41-44,52-55,63-66`).
   The order is insertion order of `getKelasList` (first-match id order), **not**
   sorted: the legacy `_.sortBy(juaraList, m => { m.kelas.nama })` never sorted
   (`jadwal-tanding.ts:120-122`).
6. **jQuery:** none.
7. **CSS/quirks:** `container-fluid p-0`, `h3` **Rekap Juara**, `card`,
   `card-body`, `table table-bordered`; no action buttons, no filters. `thead`
   structure quirk above.
8. **Edge cases:** no active tournament → 302; empty `juaraList` → empty table;
   a class whose bracket is incomplete/empty gets `-` rows, not a 500
   (normalised by `src/domain/rekap.ts:150-165`); a deleted kelas row would make
   the domain throw `RekapMedaliError` (500) — legacy `findOrFail` also threw;
   no CSRF on GET; flash dead.

### 8.2 `/pertandingan/rekap-medali` — medal matrix

1. **URL/handler/view:** `GET /pertandingan/rekap-medali`
   (GET+POST, `manifest.ts:68-69`) → `JadwalTandingController.rekapMedali` →
   `src/http/handlers/jadwal-tanding.ts:126-135` → `rekap/rekap-medali.edge`.
2. **Data:** local `rekapMedali = getRekapMedali(activeId)`
   (`src/domain/rekap.ts:242-340`) plus `tournament`. Shape:
   `{ tournament, kelasList:[{kelas_id,nama}], kontingenList:[{id,nama}],
   rekapList: Record<kontingenId,{kontingen,medali,jumlah:{emas,perak,perunggu,total},
   jumlahPerKelas:Record<kelasId,{emas?,perak?,perunggu?}>}> }`.
   Usage: `@each(kelas in rekapMedali.kelasList)` twice (header rows, `:19,28`),
   `{{kelas.nama}}` (`:20`), `@each(kontingen in rekapMedali.kontingenList)`
   (`:37`), `{{kontingen.nama}}` (`:40`), `@set('k', kontingen)` (`:41`),
   `@set('kelasEmas', rekapMedali.rekapList[k.id].jumlahPerKelas[kelas.kelas_id]['emas'])`
   etc. (`:43-45`), totals `@set('jumlahEmas', rekapMedali.rekapList[k.id].jumlah['emas'])`
   etc. (`:50-53`).
3. **Screen endpoint:** `GET /api/v2/screens/rekap-medali` — **landed**
   (`REKAP_MEDALI_SCREEN_PATH`, `shared/jadwal.ts:36,256-310`; loader
   `src/api/screens/rekap.ts:116-153`). Calls `getRekapMedali(activeId)` and
   projects the DTO above; `medalPerKelasSchema` encodes the blank-cell decision
   as `number | null`. Note the seeded data **throws**
   (`RekapMedaliError` for a medal attributed to a cross-tournament kontingen,
   `src/domain/rekap.ts:213-230,296-309`) — the API seam turns that into
   `500 {code:'INTERNAL'}`, matching the legacy 500. The React screen shows an
   error state with retry; it is not a client bug.
4. **Mutations/fields:** none; POST parity only, no fields read.
5. **Table:** `table.table.table-bordered` (`:14`). Two header rows:
   row 1 = `No` (3%, rowspan 2) / `Kontingen` (5%, rowspan 2) / per kelas
   `<th colspan="3" width="20%">{{kelas.nama}}</th>` / `E` / `P` / `PG` / `Total`
   (each 3%, rowspan 2); row 2 = for each kelas `E` / `P` / `PG` (`:16-34`).
   Body: one row per kontingen — `No` (`$loop.index + 1`), `kontingen.nama`, then
   for each kelas three cells with the counts, then the four totals.
   **Rendering quirk:** a missing count is `undefined`, and Edge renders a bare
   undefined identifier as the **empty string** (`{{kelasEmas}}`), so zero-medal
   cells are blank, not `0` (the `jumlahPerKelas` entry always exists but its
   `emas/perak/perunggu` keys are optional, `src/domain/rekap.ts:327-336`).
   This is already encoded in the landed DTO (`medalPerKelasSchema` uses
   `number | null`, `shared/jadwal.ts:269-281`): React renders `''` for `null`.
   Order is kontingen name A→Z (no medal ranking, `src/domain/rekap.ts:205-211`).
6. **jQuery:** none.
7. **CSS/quirks:** plain `table-bordered` with `width` hints, `card`, `h3`
   **Rekap Medali**; header spans are load-bearing (`rowspan`/`colspan`); no
   actions, no filters, no DataTables.
8. **Edge cases:** no active tournament → 302; the known seeded 500 (above);
   kontingen list contains only the tournament's rows (deleted-tournament
   kontingen rows are excluded by `WHERE tournament_id`, hence the preserved
   crash); empty tournament → header with no kelas groups and one row per
   kontingen (all totals empty/blank); GET is read-only; flash dead.

---

## 9. Consolidated jQuery/vex/select2 replacement inventory

This covers every behaviour in `public/js/digisilat-admin.js` (873 lines) that
touches an in-scope admin page. Live-page behaviour (pengumuman winner modal,
socket score events) belongs to the live-screen workstream.

| # | Legacy (lines) | Trigger | Page(s) | React replacement |
|---|---|---|---|---|
| 1 | `:4-8` | read `.wrapper[data-csrf]` → `window._csrf` | all | `GET /api/v2/csrf` (`web/src/queries.ts:28-35`); pass token to each POST |
| 2 | `:10` | `.js-select2` init | undian/jadwal forms | native `<select>` styled by `form-control` (`docs/REACT_FULL_MIGRATION.md:47-49`) |
| 3 | `:12-14` | `.js-auto-submit` change → `closest('form').submit()` | undian/jadwal filters | `onChange` → `navigate({search:{kelas\|kategori}})` or `form.requestSubmit()` |
| 4 | `:16-19` | `#datatables-turnamen` | tournament list | `DataTable` responsive, no length change |
| 5 | `:21-27` | `.datatables-kategori` (each) | kategori, peserta lists, venue/pool tables | `DataTable` responsive, no length change |
| 6 | `:29-36` | `.datatables-undian` | undian/tanding | `DataTable` + `paginationPerPage:50` |
| 7 | `:38-45` | `.datatables-pertandingan` (each) | jadwal tanding/seni round tables | `DataTable` with no sortable columns |
| 8 | `:47-59` | `ajaxAndReload(url,id)` | tournament activate/delete | POST helper + `router.invalidate()`/reload |
| 9 | `:61-72,218` | `.js-turnamen-activate` | tournament list | confirm `Yakin ingin mengaktifkan turnamen ?` → POST `/tournament/activate` |
| 10 | `:74-85,219` | `.js-turnamen-delete` | tournament list | confirm `Yakin ingin menghapus turnamen ?` → POST `/tournament/delete` |
| 11 | `:87-107` | `toTypeName` | kategori dialogs | small mapping constant for dialog titles |
| 12 | `:109-128,220` | `.js-kategori-create` | kategori | modal with hidden type + `nama` required, buttons `Simpan`/`Kembali` → POST `/kategori/save` |
| 13 | `:146-166,221` | `.js-kategori-edit` | kategori | modal prefilled from row data + card type → POST `/kategori/update` |
| 14 | `:168-191,222` | `.js-kategori-delete` | kategori | confirm `Yakin ingin menghapus data ?` → POST `/kategori/delete` |
| 15 | `:193-216,223` | `.js-peserta-delete` | peserta lists | confirm same copy → POST `/peserta/delete/:type` |
| 16 | `:225-232` | `.js-tournament-change-image` | tournament edit | state-driven file-input swap (§3.3) |
| 17 | `:243-289` | `.js-undian-undi` | undian tanding/seni | draw modal + slot-machine animation, one **Draw** action → POST `/undian/undi` |
| 18 | `:300-310` | `String.prototype.includes` polyfill | all | not needed (modern browsers) |
| 19 | `:312-377` | bracket init (`.js-data-peserta`, `jumlah_peserta`, `template_bagan`, `.js-bracket-wrapper`) | undian/tanding | React bracket component with the same label mapping and `teamWidth:300` |
| 20 | `:379-422` | `.js-contoh-bagan` + XHR `/template-bagan.json` | undian/bagan | fetch static JSON, 49 brackets, `teamWidth:200` |
| 21 | `:442-464` | socket init from gelanggang buttons | jadwal pages | **drop** for admin screens: no admin button carries `data-aktif`, so the emit never fires; keep sockets for live screens |
| 22 | `:466-478` | `.js-turnamen-generate-jadwal` | sidebar CTA | confirm copy §2.1 then `location.href` (GET) |
| 23 | `:480-533` | `.js-jadwal__atur-pertandingan` | jadwal tanding | modal (Nomor Partai text, Nomor Gelanggang select `1..jumlah_gelanggang`) → POST `/pertandingan/jadwal/update-partai` |
| 24 | `:535-589` | `.js-jadwal__atur-pertandingan-seni` | jadwal seni | modal (Nomor Penampil text prefilled, Nomor Pool select `1..jumlah_pool`) → POST `/pertandingan/jadwal/update-partai-seni` |
| 25 | `:591-613` | `.js-gelanggang__mulai-pertandingan` | jadwal tanding | POST `{id,nomor_gelanggang,status}` then invalidate |
| 26 | `:615-637` | `.js-gelanggang__mulai-pertandingan-seni` | jadwal seni | POST `{id,nomor_pool,status}` then invalidate |
| 27 | `:780-808` | `.js-undian-export-to-excel` | undian/tanding | loading state, POST `/undian/export`, then `GET /file/download?filename=` |
| 28 | `:827-841` | `.js-peserta-add-group-item`, `.js-peserta-seni-add-group-item`, `.js-peserta-add-group-submit` | create-group pages | dynamic row state + single form submit with repeated field names |
| 29 | `:852-871` | `.js-bracket-info-wrapper` | jadwal tanding | fetch/POST `/pertandingan/bracket-info`, render React bracket `teamWidth:300` |

jQuery `data-*` → JS-key mapping that must stay semantically identical where the
value is read: `data-url→url`, `data-id→id`, `data-type→type`, `data-tipe→tipe`,
`data-nama→nama`, `data-label→label`, `data-undian→undian`,
`data-peserta-undian→pesertaUndian`, `data-kategori→kategori`, `data-kelas→kelas`,
`data-nomor-gelanggang→nomorGelanggang`, `data-nomor-pool→nomorPool`,
`data-nomor-penampil→nomorPenampil`, `data-nomor-undian→nomorUndian`,
`data-nama-kontingen→namaKontingen`, `data-aktif→aktif`, `data-status→status`
(`docs/audit/06-ui-views.md:402`). React reads them as the kebab-case attributes,
so no mapping bug space — but don't rename the attributes if markup parity is
being diffed.

---

## 10. CSS classes / ids to preserve (admin pages)

| Area | Must keep |
|---|---|
| Shell | `.wrapper`, `#sidebar.sidebar`, `.sidebar-content.js-simplebar`, `.sidebar-brand`, `.sidebar-nav`, `.sidebar-item`, `.sidebar-link`, `.sidebar-header`, `.sidebar-cta`, `.main`, `.navbar-bg`, `.turnamen-active-text`, `.badge.bg-primary`, `main.content`, `.footer`, `.container-fluid` |
| Layout | `.container-fluid.p-0`, `.row`, `.col-12`, `.col-auto`, `.col-md-6`, `.mb-1/.mb-2/.mb-3`, `.d-none.d-sm-block`, `.float-end`, `.pl-0`, `.mt-n1`, `.text-right`, `.breadcrumb`, `.bg-transparent`, `.p-0`, `.mt-1`, `.mb-0` |
| Cards/tables | `.card`, `.card-header`, `.card-body`, `.card-title`, `table.table`, `.table-striped`, `.table-bordered`, `.table-full-width` (`public/css/digisilat-admin.css:8-10`), `#datatables-turnamen`, `.datatables-kategori`, `.datatables-undian`, `.datatables-pertandingan`, `style="width:100%"` |
| Forms | `.form-label`, `.form-control`, `.col-form-label`, `.img-thumbnail.pe-2`, `.btn`, `.btn-primary`, `.btn-sm`, `.btn-info`, `.btn-danger`, `.btn-success`, `.btn-dark`, `.d-grid` |
| Undian | `.js-bracket-wrapper`, `.js-contoh-bagan`, `.js-bracket-name`, `.js-bracket`, `.undian-box-wrapper`, `.undian-box`, `.undian-nama` (`public/css/digisilat-admin.css:12-20,36-39`), `.vex-undian-wrapper` (legacy dialog class) |
| Hooks | every `js-*` class in §9, `#template-peserta-tanding-massal`, `#template-peserta-seni-massal`, `.js-download-form`, `.js-data-peserta` |
| Headings/copy | `Turnamen`, `Daftar Turnamen`, `Tambah Turnamen`, `Tambah Turnamen Baru` (also on edit), `Kategori`, `Daftar Kontingen/Kelas/Kategori Seni`, `Tambah Kategori Seni`, `Peserta`, `Daftar Pesilat Tanding/Seni`, `Daftar Official`, `Formulir Peserta`, `Tambah Pesilat`, `Tambah Pesilat Massal`, `Undian Tanding`, `Undian Seni`, `Contoh Bagan`, `Daftar Pertandingan`, `Jadwal Tanding`, `Daftar Penampilan`, `Jadwal Seni`, `Rekap Juara`, `Rekap Medali`, `Simpan`, `Aktif`, `Aktifkan`, `Undi`, `Kunci Undian`, `Export To Excel`, `Cetak Jadwal`, `Luncurkan Gelanggang`, `Luncurkan Pool`, `Reset Gelanggang`, `Reset Pool`, `Reset Nomor Penampil`, `Atur`, `Mulai`, `Hentikan Pertandingan`, `Seluruh Kelas`, `Seluruh Kategori`, `Pilih …`, `BYE`, `Undian Dikunci` |

Markup quirks worth preserving (or fixing only with sign-off): bare `<th>`s in
`rekap-juara.edge:15-20`; two-row header spans in `rekap-medali.edge:16-34`;
unquoted `data-url` in `tournament/index.edge:51`; stray `</li>` in
`layout.edge:38,44`; no-`value` first options in peserta/kategori selects; the
`X Ganti` leading space (`tournament/edit.edge:53,64`); `Turnamen : ` badge
spacing (`layout.edge:130`); the `kelas`/`kategori` selection bug in
`jadwal/seni.edge:23`.

---

## 11. Edge cases checklist (apply per screen)

1. **CSRF:** every POST needs `_csrf` (field or header). 403 is an **HTML** page
   (`src/app.ts:95-99`); a fetch-based mutation must detect it and show an error.
   Mutation flow should fetch `/api/v2/csrf` first (the layout cannot supply the
   token once Edge is gone).
2. **No active tournament:** kategori/peserta return `tournament: null`;
   undian/jadwal/rekap throw `NOT_FOUND` with the "Belum ada turnamen aktif"
   message (`src/api/screens/jadwal.ts:50-56` is the shared pattern). Either way
   the screen navigates to `/tournament` or shows the notice — never a 500. The
   handler-level equivalent is `requireTournament`
   (`src/http/handler-helpers.ts:73-75`). Never dereference
   `activeTournament.id` in a loader.
3. **Flash:** the flash banners are dead (never written by the legacy app;
   `partials/flash.edge` + `src/http/context.ts:53,160-172`). Do not build a flash
   system for parity; use local error states for API failures.
4. **Empty states:** most legacy pages render an empty table with **no message**
   (tournament/kategori/peserta/jadwal); the undian pages hide the whole content
   card when `pesilatList.length == 0`. A React empty-state row is a visual
   addition; keep it only if agreed.
5. **Redirects:** every form POST is a 302 to a GET page; two JSON exceptions are
   listed in §2.2. Never change a redirect answer to JSON without updating the
   contract (the legacy client reloads on success and stays silent on failure).
6. **Error statuses:** 404 for a missing `tournament.edit`/`kategori-seni.edit`/
   `peserta.edit` row (`ctx.notFound` in `admin.ts`); **500** for a missing row on
   `update`/`delete` mutations and for `kategori-seni/delete/:id`, matching legacy
   (`docs/audit/01-http-routes.md:398-404`); 501 for `rekap-medali-seni`.
7. **Names/data quirks:** `pesilatNamaList.join(',')` breaks on commas (undian
   animation only); `template_bagan` raw JSON in a single-quoted attribute
   breaks on an apostrophe; `data-*` attributes in React must be strings; relation
   chains can be `null` (render `''`, not the literal `undefined` that Edge
   produced).
8. **No permissions:** no auth, no RBAC, no hidden-by-role actions (audit 01
   §14.1; `/api/v2` unauthenticated by decision, `src/api/index.ts:16-19`).
9. **Downloads/prints stay server-side:** `/file/download`,
   `/pertandingan/cetak-*`, `/pertandingan/export-pdf` are never React screens
   (`docs/REACT_FULL_MIGRATION.md:18-19`); links must keep working with the
   current query parameters.
10. **Recreate the drawer order:** all list screens must preserve the domain
    order (id ascending for master rows, `getKelasList` insertion order for
    rekap, kontingen name A→Z for medali, ronde ascending for jadwal) — the
    loaders already provide it; never re-sort in React.

---

## 12. Open decisions to record before implementation

1. **First draw without an `undian` row** (`undian/*.edge` only renders
   Undi/Kunci/Export when `undian` exists): show Undi whenever the athlete list is
   non-empty (fix) or keep the dead-end (parity). Recommended: fix, since the
   screen loader can expose `pesilatList.length`.
2. **Null relation rendering** (`{{ pesilat.kelas.nama }}` → literal `undefined`):
   render empty string in React (fix) — same for `pertandingan.kelas.nama` in
   jadwal tables.
3. **Blank vs `0` in rekap-medali cells — resolved.** The landed
   `medalPerKelasSchema` (`shared/jadwal.ts:269-281`) uses `number | null`, so a
   missing count is `null` and the screen prints the empty string, matching the
   Edge `{{kelasEmas}}` bare-identifier behaviour. Do not cast to `0`.
4. **Empty-state messages** on list screens: add a small "Belum ada data" line or
   keep the legacy blank table/body.
5. **`data-nomor-undian` animation in a React dialog:** replicate the 40 ms
   interval slot-machine or replace it with a simpler shuffling animation; the
   CSS classes (`.undian-box`, `.undian-nama`) should remain.
6. **Bracket component:** the legacy widget is `jquery.bracket`; pick the React
   bracket library/implementation and confirm the `init/teamWidth` data shape
   (`bracketData.teams/results`) before porting undian-tanding, jadwal-tanding
   and undian-bagan together.
7. **`jumlah_gelanggang` / `jumlah_pool` in the tournament DTO — resolved.**
   `scheduleTournamentSchema` (`shared/jadwal.ts:44-53`) is the dedicated
   active-tournament header for jadwal/rekap; `tournamentRowSchema` stays as-is
   for the list screen.
