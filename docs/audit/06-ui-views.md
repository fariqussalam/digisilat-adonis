# 06 — UI / View Layer Audit (Edge templates + admin JS)

**Repo:** `/home/agent/digisilat-adonis`, branch `rewrite` (AdonisJS 4.1 fullstack app, package metadata `package.json:3`).
**Scope:** all 46 files under `resources/views/`, `public/js/digisilat-admin.js` (874 lines), `public/css/digisilat-admin.css`, `public/css/app.css` (header only), plus enough controller/middleware reading to map views → routes → data keys.
**Deliverable of this doc:** the exact *render contract* a Bun + SQLite rewrite must reproduce if "same HTML, same CSS, same visible behavior" is to hold.

**How the facts below were established**

| Evidence type | Method |
|---|---|
| File→route→data mapping | `start/routes.js`, `app/Controllers/Http/*.js` (`view.render` call sites), `start/kernel.js` middleware order |
| Template-engine semantics | Read the exact engine sources vendored in the workspace install: `edge.js@1.1.4`, `@adonisjs/framework@5.0.13`, `@adonisjs/shield@1.0.8`, `@adonisjs/session@1.0.29` (versions confirmed in `package-lock.json`) |
| Rendering behaviour | Actually rendered templates with that engine (`index`, `partials/flash`, `partials/mustache`, plus synthetic probes for falsy values, `@set`, `range`, `$loop`, inline-tag behaviour) |
| Assets | `stat` of every path referenced by a template; all results in §5 |
| DOM contract | Selector strings extracted from `public/js/digisilat-admin.js` and `public/pertandingan/assets/js/modul/*.js`, matched against template `class=`/`id=`/`data-*` occurrences |

Convention: `file:line` is repo-relative. "Verified" = reproduced by execution or by reading engine source; "inferred" = marked inline.

---

## 0. Executive summary for the rewrite

1. **Engine subset is tiny and stable.** Only `@layout`, `@section/@endsection`, `@include`, `@each/@endeach` (with `$loop.index`), `@if/@elseif/@else/@endif`, `@set`, Edge comments `{{-- --}}`, escaped `{{ }}` and raw `{{{ }}}` are used. 15 directives/helpers total; no `@unless`, `@component`, `@slot`, `@yield`, `@raw`, `@debugger`, no `@each(..., include: ...)`.
2. **Global helper surface:** `route()`, `style()`, `script()`, `csrfToken`, `csrfField()`, `url`, `range()`, `lowerCase()`, `$loop`, and (unused but registered) `is()`, `old()`/`flashMessage()`/`errors()` from the session provider.
3. **One raw-output site only:** `undian/tanding.edge:85` `{{{ templateBagan }}}` (JSON blob into a `value='...'` attribute). Everything else escapes.
4. **Escaping semantics are idiosyncratic and must be cloned exactly** (§2.3): bare identifiers that are falsy render `""`; member chains render `"undefined"`/`"null"`/`"false"` literally. That is why every template writes `{{ x ? x : "-" }}` guards.
5. **Two base layouts + one gelanggang layout, and a 15 KB admin JS file that is the real page controller.** `public/js/digisilat-admin.js` is hand-written (not bundled) and is coupled to specific `js-*` classes and `data-*` keys (§3.8). `public/js/app.js` (1.6 MB) and `public/css/app.css` (414 KB) are **prebuilt bundles with no source in the repo** and must be shipped byte-identical (§8.1).
6. **The live-scoring pages (`tanding/*`, `seni/**`) are a second, older UI stack** — Bootstrap 3 from `/pertandingan/`, 17 module JS files, their own layout (`layouts/pertandingan.edge`), and heavy `data-juri`/`data-ronde`/`data-sudut`/`data-tipe` grids (§4).

---

## 1. View inventory (all 46 files)

Legend: **Layout** = `@layout(...)` target. **Data** = locals the template reads (`{{ … }}` or `@if`/`@each`/`@set` sources). `activeTournament` is shared by `App/Middleware/TournamentHelper.js` on **every** view (registered globally in `start/kernel.js:24`); it is listed only where actually consumed.

### 1.1 Entry + layouts + partials

| # | File | Rendered by (route → controller action) | Layout | Data consumed | Purpose |
|---|---|---|---|---|---|
| 1 | `resources/views/index.edge` | `GET /` → `Route.on('/').render('index')` (`start/routes.js:23`) | `layouts/layout` | — | Placeholder landing card: "Welcome to DigiSilat Scoring System" |
| 2 | `resources/views/layouts/layout.edge` | (layout) all admin/public pages | — | `activeTournament.{nama,jadwal_generated,jadwal_seni_generated}`, `url`, `csrfToken` | AdminKit sidebar+navbar+footer shell; loads all jQuery-plugin assets |
| 3 | `resources/views/layouts/gelanggang.edge` | (layout) `tanding.admin`, `seni.admin` | — | `csrfToken` | Minimal wrapper (no sidebar): page area + footer + same JS/CSS set as admin layout |
| 4 | `resources/views/layouts/pertandingan.edge` | (layout) all `tanding.*`, `seni.*`, `seni/jadwal` | — | `title` (never supplied → renders empty), `pertandingan.id`, `tournament.id`, `csrfToken` | Bootstrap 3 “arena” layout with hidden id/csrf inputs and per-page `module_css` / `module_js` slots |
| 5 | `resources/views/partials/flash.edge` | included by 9 pages (§2.2) | — | `flash.message`, `flash.error` | Success/danger alert boxes — **dead code**: `flash` is never shared (session shares `flashMessages`), so both `@if`s are always false |
| 6 | `resources/views/partials/mustache.edge` | `@include` from `layouts/layout.edge:182` | — | `kelasList`, `kategoriList` | Two `<script type="x-tmpl-mustache">` blocks for “Tambah Pesilat Massal”; selects only populate on pages that happen to pass those lists |
| 7 | `resources/views/partials/pengumuman.edge` | `@include` from `tanding/admin.edge:128` | — | `pertandinganAktif.id`, `url` | Modal `#modalPengumumanPemenang` + `#menangAngkaTemplate` + `#juriSeriTemplate` |

### 1.2 Tanding (live scoring)

| # | File | Rendered by | Layout | Data consumed | Purpose |
|---|---|---|---|---|---|
| 8 | `tanding/admin.edge` | `GET tanding/gelanggang/:nomor_gelanggang` → `TandingController.gelanggang` (`TandingController.js:57`) | `layouts/gelanggang` | `nomor_gelanggang`, `halaman[].{name,label}`, `pertandinganList[]`, `pertandinganAktif` | Gelanggang control panel: schedule table, running match, links to 4 live pages, “Pengumuman Pemenang” |
| 9 | `tanding/dewan.edge` | `GET tanding/gelanggang/:nomor_gelanggang/:halaman` (`halaman=dewan`) → `TandingController.halaman` (`:71`) | `layouts/pertandingan` | `pertandingan.{id,kelas.nama,nomor_partai,merah.*,biru.*}`, `tournament.{nama,tempat,waktu,logo_1,logo_2}`, `request_params.for_printed`, `current_url`, `url` | Printable dewan scoresheet (5 jurors × 3 rounds × 3 columns + totals + winner block) |
| 10 | `tanding/juri.edge` | same route, `halaman=juri` | `layouts/pertandingan` | `request_params.nomor_juri`, `tournament.nama`, `pertandingan.{kelas.nama,merah.*,biru.*}` | Juror keypad (merah 1/2/3, 1+1…, minus; biru mirrored) + `#modalJuri` juror-number modal |
| 11 | `tanding/timer.edge` | same route, `halaman=timer` | `layouts/pertandingan` | — | Timer controls (start/pause/reset, preset 120/60/30/10/300 s, manual set) + round counter |
| 12 | `tanding/display.edge` | same route, `halaman=display` | `layouts/pertandingan` | `tournament.{nama,logo_1,logo_2}`, `pertandingan.kelas.nama` | Big public scoreboard: names, poin merah/biru, per-juror per-round matrix, timer |

### 1.3 Seni (live scoring, 3 disciplines × 4 halaman + 2 shell pages)

| # | File | Rendered by | Layout | Data consumed | Purpose |
|---|---|---|---|---|---|
| 13 | `seni/admin.edge` | `GET seni/pool/:nomor_pool` → `SeniController.pool` (`SeniController.js:22`) | `layouts/gelanggang` | `nomor_pool`, `halaman[].{name,label}`, `pertandinganList[]`, `pertandinganAktif` | Pool control panel |
| 14 | `seni/jadwal.edge` | `GET pertandingan/lihat-jadwal/pool/:nomor_pool` → `JadwalSeniController.lihatJadwal` (`:237`) | `layouts/pertandingan` | `nomor_pool`, `pertandinganList[].{kategori,pesilat,kontingen,nomor_penampil}` (flat strings) | Plain printable pool table (also used for “lihat” preview) |
| 15 | `seni/tunggal/juri.edge` | `GET seni/pool/:nomor_pool/juri` → `SeniController.halaman` with `page = seni.${tipeSeni}.${halaman}` (`:35`) | `layouts/pertandingan` | `request_params.nomor_juri` | Tunggal juror pad: 14 jurus, nilai kebenaran/kemantapan/hukuman, 5 buttons sets, 4 modals |
| 16 | `seni/tunggal/dewan.edge` | `…/dewan` | `layouts/pertandingan` | `nomor_pool`, `pertandingan.{nomor_penampil,pesilat.nama,kontingen.nama}`, `tournament.*`, `request_params.for_printed`, `current_url` | Tunggal printable scoresheet |
| 17 | `seni/tunggal/display.edge` | `…/display` | `layouts/pertandingan` | `pertandingan.{pesilat.nama,kategori.nama,nomor_pool,nomor_penampil,kontingen.nama}`, `tournament.{nama,logo_1,logo_2}` | Tunggal public board |
| 18 | `seni/tunggal/timer.edge` | `…/timer` | `layouts/pertandingan` | — | Tunggal timer (start/pause/reset only) |
| 19 | `seni/ganda/juri.edge` | as #15 with `tipeSeni=GANDA` | `layouts/pertandingan` | `request_params.nomor_juri` | Ganda juror pad: TSB/KMN/PGN/hukuman states |
| 20 | `seni/ganda/dewan.edge` | `…/dewan` | `layouts/pertandingan` | `pertandingan.{nomor_pool,nomor_penampil,nomor_pool,kontingen}`, `tournament.*` | Ganda scoresheet (7 hukuman types, 4 value tables) |
| 21 | `seni/ganda/display.edge` | `…/display` | `layouts/pertandingan` | `pertandingan.{pesilat.nama,kategori.nama,nomor_pool,nomor_penampil}`, `tournament.*` | Ganda public board |
| 22 | `seni/ganda/timer.edge` | `…/timer` | `layouts/pertandingan` | — | Ganda timer |
| 23 | `seni/regu/juri.edge` | as #15 with `tipeSeni=REGU` | `layouts/pertandingan` | `request_params.nomor_juri` | Regu juror pad: 12 jurus |
| 24 | `seni/regu/dewan.edge` | `…/dewan` | `layouts/pertandingan` | `pertandingan.{nomor_pool,nomor_penampil,pesilat.nama,kontingen.nama}`, `tournament.*` | Regu scoresheet (12 jurus, 6 hukuman types) |
| 25 | `seni/regu/display.edge` | `…/display` | `layouts/pertandingan` | `pertandingan.{pesilat.nama,kategori.nama,nomor_pool,nomor_penampil,kontingen.nama}`, `tournament.*` | Regu public board |
| 26 | `seni/regu/timer.edge` | `…/timer` | `layouts/pertandingan` | — | Regu timer |

### 1.4 Tournament / Kategori / Peserta (admin CRUD)

| # | File | Rendered by | Layout | Data consumed | Purpose |
|---|---|---|---|---|---|
| 27 | `tournament/index.edge` | `GET tournament` → `TournamentController.index` (`:24`) | `layouts/layout` | `tournamentList[].{id,nama,tempat,waktu,is_active}` | Turnamen list w/ activate/delete/edit |
| 28 | `tournament/create.edge` | `GET tournament/create` → `.create` (`:28`) | `layouts/layout` | — | Create form (nama/tempat/waktu) |
| 29 | `tournament/edit.edge` | `GET tournament/edit/:id` → `.edit` (`:40`) | `layouts/layout` | `tournament.{id,nama,tempat,waktu,logo_1,logo_2}` | Edit form + logo upload/change |
| 30 | `kategori/index.edge` | `GET kategori` → `KategoriController.index` (`:17`) | `layouts/layout` | `typeList[].{type,name,list[].{id,nama}}`, `kategoriSeniList[].{id,nama,jenis}` | 4 category tables (Kontingen/Kelas/Seni/Jabatan) + Kategori Seni table |
| 31 | `kategori/create_seni.edge` | `GET kategori-seni/create` → `.createSeni` (`:39`) | `layouts/layout` | — | Create Kategori Seni (nama + jenis TUNGGAL/GANDA/REGU) |
| 32 | `kategori/edit_seni.edge` | `GET kategori-seni/edit/:id` → `.editSeni` (`:54`) | `layouts/layout` | `kategori.{id,nama,jenis}` | Edit Kategori Seni |
| 33 | `peserta/tanding.edge` | `GET peserta/tanding` → `PesertaController.tanding` (`:23`) | `layouts/layout` | `pesilatList[].{id,nama,kelas.nama,kontingen.nama}` | Pesilat Tanding table |
| 34 | `peserta/seni.edge` | `GET peserta/seni` → `.seni` (`:31`) | `layouts/layout` | `pesilatList[].{id,nama,kategoriSeni.nama,kontingen.nama}` | Pesilat Seni table |
| 35 | `peserta/official.edge` | `GET peserta/official` → `.official` (`:39`) | `layouts/layout` | `officialList[].{id,nama,kontingen.nama,jabatan.nama}` | Official table |
| 36 | `peserta/create.edge` | `GET peserta/create/:type` → `.create` (`:53`) | `layouts/layout` | `type`, `kelasList[]`, `seniList[]`, `jabatanList[]`, `kontingenList[]` | Dynamic create form (3 shapes by `type`) |
| 37 | `peserta/edit.edge` | `GET peserta/edit/:type/:id` → `.edit` (`:120`) | `layouts/layout` | `type`, `pesilat.{id,nama,kelas_id,kategori_seni_id,jabatan_id,kontingen_id}`, 4 lists | Dynamic edit form with `selected` logic |
| 38 | `peserta/create-group-tanding.edge` | `GET peserta/create-group/tanding` → `.createGroup` (`:199`) | `layouts/layout` | `type`, `kelasList[]`, `kontingenList[]` | Bulk-add pesilat tanding (JS clones mustache row) |
| 39 | `peserta/create-group-seni.edge` | `GET peserta/create-group-seni` → `.createSeniGroup` (`:246`) | `layouts/layout` | `type`, `kategoriList[]`, `kontingenList[]` | Bulk-add pesilat seni |

### 1.5 Undian / Jadwal / Rekap

| # | File | Rendered by | Layout | Data consumed | Purpose |
|---|---|---|---|---|---|
| 40 | `undian/tanding.edge` | `GET undian/tanding` → `UndianController.tanding` (`:29,47,66`) | `layouts/layout` | `kelasList[]`, `kelas`, `pesilatList[]` (+`.kontingen`,`nomor_undian`), `undian.{id,is_locked}`, `pesilatNamaList`, `jumlahPeserta`, `templateBagan` | Draw page: kelas selector, peserta table, Undi / Kunci / Export buttons, bracket container |
| 41 | `undian/seni.edge` | `GET undian/seni` → `.seni` (`:80,112,133`) | `layouts/layout` | `kategoriSeniList[]`, `kategori`, `pesilatList[]` (+`.kategoriSeni`), `undian.{id,is_locked}`, `pesilatNamaList`, `jumlahPeserta` | Same for seni (no bracket) |
| 42 | `undian/bagan.edge` | `GET undian/bagan` → `.bagan` (`:144`) | `layouts/layout` | `templateBagan` (escaped this time) | “Contoh Bagan” gallery: renders 49 brackets from `/template-bagan.json` |
| 43 | `jadwal/tanding.edge` | `GET pertandingan/jadwal/tanding` → `JadwalTandingController.jadwalTanding` (`:99`) | `layouts/layout` | `kelasList[]`, `kelas`, `rondePertandinganList[].{ronde,pertandinganList[]}`, `gelanggangMap`, `activeTournament.{jumlah_gelanggang,jadwal_generated,…}` | Two sections: round-by-round schedule + per-gelanggang launch tables; setup form when `jumlah_gelanggang == 0` |
| 44 | `jadwal/seni.edge` | `GET pertandingan/jadwal/seni` → `JadwalSeniController.jadwalSeni` (`:92`) | `layouts/layout` | `kategoriList[]`, `pertandinganList[]`, `kategori`, `poolMap`, `activeTournament.jumlah_pool` | Appearance list + per-pool launch tables; setup form when `jumlah_pool == 0` |
| 45 | `rekap/rekap-juara.edge` | `GET pertandingan/rekap-juara` → `.rekapJuara` (`:164`) | `layouts/layout` | `juaraList[].{kelas.nama,rekapJuara.{juara1,juara2,juara3[0],juara3[1]}}` | Winners recap, 4 rows per kelas (rowspan=4) |
| 46 | `rekap/rekap-medali.edge` | `GET pertandingan/rekap-medali` → `.rekapMedali` (`:177`) | `layouts/layout` | `rekapMedali.kelasList[].{nama,kelas_id}`, `rekapMedali.kontingenList[].{id,nama}`, `rekapMedali.rekapList[kontingenId].jumlahPerKelas[kelasId].{emas,perak,perunggu}`, `….jumlah.{emas,perak,perunggu,total}` | Medal matrix (E/P/PG per kelas + totals) |

**Missing view referenced by a live route:** `JadwalTandingController.rekapSeni` calls `view.render('rekap.rekap-medali-seni', …)` (`:187`) but no such `.edge` exists (also does not `return` the render). `GET pertandingan/rekap-medali-seni` is therefore broken today → see §7.

---

## 2. Edge template features actually used (exhaustive)

### 2.1 Engine identity

| Piece | Version | Source |
|---|---|---|
| `edge.js` | **1.1.4** | `package-lock.json` (dependency of framework) |
| `@adonisjs/framework` | 5.0.13 (Adonis 4.1 app) | `package.json:26`, lock |
| `@adonisjs/shield` | 1.0.8 → provides `csrfToken`, `csrfField()` | `config/shield.js` (`csrf.enable = true`) |
| `@adonisjs/session` | 1.0.29 → provides `old()`, `flashMessage()`, `errors()`, `hasErrors()`, `getErrorFor()`, `hasErrorFor()`; shares `flashMessages` (not `flash`) | `src/Session/FlashGlobals.js`, `src/Session/Middleware.js:51-65` |

The framework registers these view globals (`@adonisjs/framework/src/View/globals.js`): `route`, `assetsUrl`, `style`, `script`. Edge itself registers built-in globals (`edge.js/src/Globals/index.js`): `range`, `batch`, `toJSON`, `first`, `last`, `groupBy`, `size`, `el`, `elIf`, `camelCase`, `upperCase`, `upperFirst`, `lowerCase`, `lowerFirst`, `capitalize`, `truncate`, `toAnchor`, `urlEncode`, `orderBy` — **only `range` and `lowerCase` are used by this app.**

Additionally, `AppProvider` shares per-request locals (`…/providers/AppProvider.js:349-358`): `request`, **`url`** (= `ctx.request.url()`), and helper `is(matchWith)`.

### 2.2 Directive + helper usage matrix (counts over `resources/views/**`)

| Feature | Uses | Where (examples) | Notes for reimplementation |
|---|---|---|---|
| `@layout('…')` | 40 | every page except the 3 layouts + 3 partials (`index.edge:1`, `tanding/dewan.edge:2`, …) | always the first non-blank line |
| `@section('content')` | 43 | 40 pages define it + 3 layouts declare the placeholder (`layouts/layout.edge:145`, `layouts/gelanggang.edge:27`, `layouts/pertandingan.edge:39`) | child collapses to the placeholder |
| `@section('module_css')` / `('module_js')` | 9 / 18 | placeholders in `layouts/pertandingan.edge:31,75`; fills in `tanding/display.edge:2,143`, `seni/tunggal/juri.edge:2,438`, … | only honoured by `layouts/pertandingan.edge` |
| `@section('head')` used *inside a layout* | 1 | `layouts/pertandingan.edge:4-33` | nested slot: default `<head>` content + child `module_css` |
| `@endsection` | 71 | — | closes every section |
| `@include('partials/…')` | 11 | `layouts/layout.edge:182`, `tanding/admin.edge:128`, `partials/flash` ×9, `partials/mustache` ×2 (see table below) | include renders in the *including* template's data context |
| `@each(x in list)` + `@endeach` | 46 | `tournament/index.edge:35`, `jadwal/tanding.edge:36,58,120,150`, `rekap/rekap-medali.edge:19,28,42` | no `@empty`, no `@else` on each, no `index`/`key` params other than `$loop.index` |
| `$loop.index` | 13 | `tournament/index.edge:37`, `kategori/index.edge:41`, `jadwal/tanding.edge:121-122`, `jadwal/seni.edge:98-99`, `rekap/rekap-medali.edge:39` | 0-based; templates add +1 |
| `@if( … )` | 62 | everywhere | expression is a full JS-like expression (see 2.4) |
| `@elseif( … )` | 7 | `peserta/create.edge:37`, `peserta/edit.edge:38`, `jadwal/tanding.edge:173`, `jadwal/seni.edge:136`, `tanding/admin.edge:54`, `seni/admin.edge:42,83` | — |
| `@else` | 23 | `layouts/layout.edge:77,93`, `peserta/create.edge:47`, `rekap/rekap-juara.edge:30` | — |
| `@set('name', expr)` | 20 | `undian/tanding.edge:70`, `jadwal/tanding.edge:121-122`, `jadwal/seni.edge:98-99`, `rekap/rekap-juara.edge:26,37,47,58`, `rekap/rekap-medali.edge:41,43-45,50-53`, `tanding/admin.edge:113`, `seni/admin.edge:98` | writes into presenter data; value visible to later expressions in same template |
| Edge comment `{{-- … --}}` | 3 | `tanding/admin.edge:27,50`, `tanding/dewan.edge:398` | stripped from output (used to disable a `<th>`/`<td>` and a button) |
| `{{ expr }}` (escaped) | 466 values (of 481 total `{{`) | all pages | `escape-html@1.0.3` |
| `{{{ expr }}}` (raw) | **1** | `undian/tanding.edge:85` | injects JSON into `value='…'` |
| `@{{ … }}` (mustache passthrough) | 14 | `partials/pengumuman.edge:53-64` (7), `tanding/dewan.edge:445-456` (7) | `@` escapes Edge so mustache sees `{{ }}`; **only inside `x-tmpl-mustache` scripts** |

Include map (all 11):

| Include site | Included file | Data it needs |
|---|---|---|
| `layouts/layout.edge:182` | `partials/mustache` | `kelasList`, `kategoriList` (only present on the two create-group pages) |
| `tanding/admin.edge:128` | `partials/pengumuman` | `pertandinganAktif`, `url` |
| `tournament/index.edge:10`, `kategori/index.edge:17`, `peserta/tanding.edge:10`, `peserta/seni.edge:10`, `peserta/official.edge:10`, `undian/tanding.edge:9`, `undian/seni.edge:10`, `jadwal/tanding.edge:106`, `jadwal/seni.edge:82` | `partials/flash` | `flash` (never provided) |

### 2.3 Escaping & value-rendering semantics (must be cloned exactly)

Verified by rendering with the real engine. These quirks are why the templates are written the way they are:

| Template | Value | Rendered | Why |
|---|---|---|---|
| `{{ x }}` | `0` | **empty string** | bare identifier compiles to `context.resolve('x')`, which is `_getValue(...) \|\| ''` (edge `Context.resolve`) |
| `{{ x }}` | `false`, `''`, `null`, `undefined` | **empty string** | same `\|\| ''` |
| `{{ x }}` | `"hi <b>"` | `hi &lt;b&gt;` | `escape-html` |
| `{{ a.b }}` | `null` | `null` (literal text) | member chain compiles to `accessChild(...)`, no falsy coercion |
| `{{ a.b }}` | `undefined` | `undefined` (literal text) | same — so unguarded chains *leak* the word `undefined` |
| `{{ a.b }}` | `false` | `false` (literal text) | same |
| `{{ a.b }}` | `0` | `0` | same |
| `{{ obj }}` | object/array | `[object Object]` / `1,2` | `String(obj)` |
| `{{{ x }}}` | any | raw, no escaping | Raw/MustacheTag `isSafe` path |
| `{{ style(…) }}`, `{{ script(…) }}`, `{{ csrfField() }}` | `Safe` instance | emitted verbatim (unescaped) | helper returns `this.safe(...)` |
| `@if(x != null)` | `x` missing | **true** | the directive's bare identifier also goes through `resolve()`, so `x` is `''` and `'' != null` → `true`. With `x = null` it is `false`. Same for `@if(x)` (falsy → `''` → false). |

Consequence: **guards are load-bearing.** `{{ pertandingan.nomor_partai ? pertandingan.nomor_partai : "-" }}` (`jadwal/tanding.edge:61`) is not cosmetic — without it a `null` prints `null`; a `0` would print empty. Any replacement engine that “helpfully” prints `0` for falsy values changes bytes everywhere; any that prints `null` as empty removes the literal `undefined` that `tanding/juri.edge:59,62` would otherwise emit for a bye.

### 2.4 Helpers / globals — full catalogue with citations

| Helper | Signature as used | Returns | First citations |
|---|---|---|---|
| `route(name[, params])` | `route('TournamentController.index')`, `route('TournamentController.edit', { id: tournament.id })`, `route('PesertaController.delete', {type:'tanding', id: pesilat.id})` | URL string, prefixed by `app.http.baseUrl` (empty here → `/…`) | `layouts/layout.edge:31`, `tournament/index.edge:49`, `peserta/tanding.edge:46` — 83 uses. **All routes are auto-named `Controller.method`**; `start/routes.js` has no `.as()`, so `route()` resolves via the generated names |
| `style(path[, skipExt])` | `style('css/app')`, `style('lib/vex')` | `Safe("<link rel=\"stylesheet\" href=\"/css/app.css\" />")` — appends `.css` when missing | `layouts/layout.edge:12-18` (7 uses). Verified against framework globals source |
| `script(path[, skipExt])` | `script('js/app.js')`, `script('lib/mustache.min.js')` | `Safe("<script type=\"text/javascript\" src=\"/js/app.js\"></script>")` | `layouts/layout.edge:166-178` (13), `layouts/pertandingan.edge:73`, `layouts/gelanggang.edge:69` |
| `csrfToken` (value) | `data-csrf="{{ csrfToken }}"`, `<input … value="{{ csrfToken }}">` | token string | `layouts/layout.edge:22`, `layouts/gelanggang.edge:22`, `layouts/pertandingan.edge:38` |
| `csrfField()` | `{{ csrfField() }}` | `Safe("<input type=\"hidden\" name=\"_csrf\" value=\"…\">")` | 16 forms, e.g. `tournament/create.edge:17`, `partials/pengumuman.edge:10` |
| `url` (local) | `url.includes('tournament') ? 'active' : ''` | request path string | `layouts/layout.edge:30,39,45,58,63,72,88,107,112` (9) |
| `range(a, b)` | `range(activeTournament.jumlah_gelanggang)` | lodash `_.range(a,b)` → `[0..n-1]` when called with one arg (verified) | `jadwal/tanding.edge:120`, `jadwal/seni.edge:97` |
| `lowerCase(str)` | `lowerCase(h.name)` | lower-cased string (lodash) | `tanding/admin.edge:113`, `seni/admin.edge:98` |
| `$loop.index` | `{{ $loop.index + 1 }}`, `gelanggangMap[$loop.index + 1]` | 0-based index | 13 sites, see 2.2 |
| `flash` | `flash.message` / `flash.error` | *nothing* — never shared | `partials/flash.edge:1,11` (dead) |
| `old(key)` | not used | — | registered by session provider |
| `is(path)` | not used | — | shared by `AppProvider` |

Expressions used inside directives (all verified supported): ternaries (`… ? a : b`), `==`/`!=` (loose), `&&`, `!`, `.length`, `.includes()`, `.join(',')`, object literals `{type: 'tanding'}`, array literals `[1,2,3,4]`, index access `map[expr]`, nested member chains, arithmetic `$loop.index + 1`.

`@each(n in [1,2,3,4])` (`jadwal/tanding.edge:198`, `jadwal/seni.edge:161`) and `@set('x', map[$loop.index + 1])` (`jadwal/*.edge`) both work in 1.1.4 — verified.

### 2.5 Lexing / whitespace rules (affects “byte-level” HTML)

Verified with the real engine:

1. **A directive must be the only meaningful token on its line** (leading indentation allowed). `inline-if: @if(true) X @endif` is **not** processed — it is emitted literally. Every `@if/@each/@set/@include` in this repo already obeys this.
2. **A line containing only a directive produces no output at all** — the whole line including its `\n` disappears. So `@each`/`@endif`/`@set` lines leave no blank lines; loop output is exactly the body repeated (the body's own trailing newline included).
3. `@each` body is emitted verbatim per iteration, in order; `@set` lines inside a loop re-evaluate each iteration.
4. **Layouts:** the layout file is rendered with its own text, and each `@section('name')` placeholder is replaced by the child's section content. Content outside sections in a child template is discarded (only the 3 `layouts` + `index.edge` rely on this).
5. `@section('head')` in `layouts/pertandingan.edge:4-33` also emits the layout's own default `<head>` markup; the nested `@section('module_css')` is a slot the child fills. (Child→`content` injection verified; the nested slot behaviour is inferred from Edge section semantics + layout structure, and should be pinned by a golden-file test.)
6. `@include` inserts the file inline with no wrapper; leading/trailing newlines of the included file are preserved (`partials/flash` leaves a stray newline after `</div>  `).
7. Mustache blocks (`x-tmpl-mustache`) are ordinary text to Edge, hence `@{{ }}` escaping inside them.

### 2.6 What a replacement engine must implement (minimum subset)

```
layout(name) / section(name)…endsection / include(path)
each(var in expr) … endeach        with $loop.index
if(expr) / elseif(expr) / else / endif
set('name', expr)
{{ expr }}   → htmlEscape(stringify(value)) with bare-falsy→'' and member-chain→String(value)
{{{ expr }}} → stringify(value) raw
{{-- … --}}  → strip
@{{ … }}     → literal {{ … }}
globals: route, style, script, csrfToken, csrfField, url, range, lowerCase, is, old, flashMessage, errors
```
No `yield`, `component`, `slot`, `unless`, `raw`, `debugger`, `el/elIf`, partial `include:` form, macros, or presenters are needed.

---

## 3. Admin pages, field-by-field

### 3.0 Shared chrome — `layouts/layout.edge`

| Element | Contract |
|---|---|
| `<div class="wrapper" data-csrf="{{ csrfToken }}">` (`:22`) | **primary CSRF source** for all admin JS: `$('.wrapper').data('csrf')` (`digisilat-admin.js:4`) |
| Sidebar `#sidebar` / `.sidebar-nav` (`:23-121`) | active class logic via `url.includes(...)`; two collapsible items use `data-bs-target="#peserta" data-bs-toggle="collapse"` (Bootstrap 5 markup) |
| Sidebar order | Turnamen → *Manajemen Data*: Kategori, Peserta(Tanding, Seni) → *Undian*: Undian Tanding, Undian Seni → *Pertandingan*: (Jadwal Tanding \| CTA) (Jadwal Seni \| CTA) → *Rekap* (only if both generated) |
| Conditional sidebar | `@if(activeTournament.jadwal_generated)` (`:71`) else `.sidebar-cta` with `button.js-turnamen-generate-jadwal[data-url]` (`:82`); same for `jadwal_seni_generated` (`:87,98`); “Rekap” header+links only when **both** true (`:103-117`) |
| Active tournament badge | `@if(activeTournament != null)` → `<span class="badge bg-primary">Turnamen : {{activeTournament.nama}}</span>` (`:128-132`) — note **no space** after `Turnamen` before `:`. Guard nuance (verified): a **missing** local resolves to `''`, so `'' != null` is *true* and the badge renders `Turnamen : undefined`; a shared **null** local makes the guard false and the badge is omitted. `TournamentHelper` always shares the local (null when none active) → badge hidden in practice |
| Content slot | `<main class="content">@section('content')@endsection</main>` (`:144-147`) |
| Footer | static, two `col-6` cells, `&copy;` after **DigiSilat** link |
| Script order | **`js/app.js` first, then jQuery**, then sweetalert, bootbox, datatables bundle, vex, select2, odometer, bracket, underscore, socket.io, mustache, digisilat-admin (`:166-178`) |
| Inline script | `vex.defaultOptions.className = 'vex-theme-plain'` (`:179-181`) |
| Partial include | `@include('partials/mustache')` last (`:182`) |

`js/app.js` runs before jQuery on purpose? — No: it is a *separate* bundle (Bootstrap 5/AdminKit) that includes its own jQuery? It is loaded first and jQuery 3.5.1 is loaded afterwards; AdminKit's bundle does not require `$` at parse time. **Preserve the exact order**; plugin scripts (`datatables.js`, `vex.combined.min.js`, `select2.min.js`, `jquery.bracket.min.js`) must come after `lib/jquery-3.5.1.min.js`. `js/datatables.js` (1 MB) is itself a jQuery + DataTables + Bootstrap-4 integration bundle.

### 3.1 Turnamen

`tournament/index.edge`

| Item | Contract |
|---|---|
| Table | `#datatables-turnamen` + `table table-striped table-full-width` (`:23`); JS `digisilat-admin.js:16` |
| Columns | No(5%) \| Nama \| Tempat \| Waktu \| Aktif \| (15%) |
| Row | `@each(tournament in tournamentList)`; index `{{ ($loop.index + 1) }}` (`:37`) |
| Aktif cell | `@if(tournament.is_active == true)` → `span.badge.bg-success` "Aktif" else `button.btn.btn-sm.btn-primary.js-turnamen-activate[data-id][data-url]` "Aktifkan" |
| Actions | `a.btn.btn-sm.btn-info` (edit, `route('TournamentController.edit', {id})` with `<i class="fas fa-edit">`), `button.btn.btn-sm.btn-danger.js-turnamen-delete[data-id][data-url=…delete]` (only when `is_active != true`) with `fas fa-trash` |
| Quirk | `data-url={{ route(...) }}` **unquoted** at `:51` — works only because the URL has no spaces; clone verbatim or quote carefully (HTML is equivalent, byte diff) |

`tournament/create.edge` — form `POST route('TournamentController.save')`, `csrfField()` (`:16-17`):

| Field | Type | Required | Placeholder |
|---|---|---|---|
| `nama` | text `#nama` | yes | `Nama Turnamen` |
| `tempat` | text `#tempat` | yes | `Tempat Pelaksanaan Turnamen` |
| `waktu` | text `#waktu` | yes | `Waktu Pelaksanaan Turnamen` |

`tournament/edit.edge` — `POST route('TournamentController.update')` with `enctype="multipart/form-data"` (`:23`), hidden `id` (`:27`); same 3 text fields **prefilled** `value="{{tournament.nama|tempat|waktu}}"`; logo blocks (`:50-70`):
- if `tournament.logo_1` → `<label>Logo 1</label>`, `<img src="{{tournament.logo_1}}" class="img-thumbnail pe-2">`, `button.btn.btn-primary.js-tournament-change-image.btn-sm.mt-1[data-name="logo_1"][data-label="Logo 1"]` text ` X Ganti`, hidden `url_logo_1`;
- else → `<input type="file" class="form-control" name="logo_1">`. Same for `logo_2`.
- JS replaces the whole closest `<div>` with `<label class="form-label">…</label><input type="file" class="form-control" name="…">` (`digisilat-admin.js:225-232`).

### 3.2 Kategori

`kategori/index.edge`

| Item | Contract |
|---|---|
| Outer loop | `@each(type in typeList)` → one card per type (`:20`) |
| Create button | `.btn.btn-primary.float-end.js-kategori-create[data-type="{{type.type}}"][data-url="{{route('KategoriController.save')}}"]` label `Tambah {{type.name}}` |
| Table | `table.table.table-striped.datatables-kategori.table-full-width` (one per card; JS iterates `$('.datatables-kategori')` `digisilat-admin.js:21`) |
| Columns | No(5%) \| Nama(80%) \| (15%) |
| Row buttons | `.js-kategori-edit[data-id][data-url=…update][data-nama="{{kategori.nama}}"]` (info), `.js-kategori-delete[data-id][data-url=…delete]` (danger) |
| Seni card | `a[href=route('KategoriController.createSeni')]` "Tambah Kategori Seni"; table columns No(5%)/Nama(60%)/Jenis(20%)/ (15%); `{{ kategori.jenis ? kategori.jenis : "-" }}` (`:80`); edit/delete are **anchors** to `editSeni`/`deleteSeni` (GET) — delete is a link, no confirm |

`kategori/create_seni.edge`: `POST saveSeni`, `csrfField()`; `nama` text required; `jenis` select with exactly `TUNGGAL|GANDA|REGU` (`:25-30`).
`kategori/edit_seni.edge`: `POST updateSeni`, hidden `id`; `nama` prefilled required; `jenis` select with `{{kategori.jenis == 'TUNGGAL' ? 'selected' : ''}}` per option (`:27-29`) — emits `selected` attribute or empty string (leaves `  ` double space).

### 3.3 Peserta

| Page | Table id/classes | Columns | Row action hooks |
|---|---|---|---|
| `peserta/tanding.edge` | `table.datatables-kategori.table-full-width` (`:27`) | No(5%)\|Nama(40%)\|Kelas(20%)\|Kontingen(20%)\|(15%) | edit anchor `route('PesertaController.edit',{type:'tanding',id})`; `.js-peserta-delete[data-id][data-tipe="tanding"][data-url=…delete]` |
| `peserta/seni.edge` | same | No\|Nama\|**Kategori**\|Kontingen\| | `data-tipe="seni"`, `pesilat.kategoriSeni.nama` |
| `peserta/official.edge` | same | No\|Nama\|Kontingen\|**Jabatan**\| | `data-tipe="official"`, `pesilat.jabatan.nama` |

Header buttons: tanding → `Tambah Pesilat` (`create{type:tanding}`) + `Tambah Pesilat Massal` (`createGroup{type:tanding}`); seni → `create{type:seni}` + `createSeniGroup`; official → `create{type:official}` only.

`peserta/create.edge` — `POST route('PesertaController.save', {type})`, `csrfField()`, hidden `type`:

| Field | Type | Shown when | Required | Options source |
|---|---|---|---|---|
| `nama` | text `#nama` | always | yes | placeholder `Nama Peserta` |
| `kelas` | select | `type == 'tanding'` | no attr | `kelasList` (`<option value=id>nama`), first option `<option selected="">Pilih Kelas</option>` |
| `kategoriSeni` | select | `type == 'seni'` | no attr | `seniList`, first `Pilih Kategori Seni` |
| `jabatan` | select | else (`official`) | no attr | `jabatanList`, first `Pilih Jabatan` |
| `kontingen` | select | always | no attr | `kontingenList`, first `Pilih Kontingen` |

`peserta/edit.edge` — `POST update`, hidden `id` **and** `type`; same controls, with `{{ x.id == pesilat.<x>_id ? 'selected' : '' }}` on each option (`:34,44,54,64`). Note the first `<option selected="">` stays selected when the value list also matches — clone as-is.

**Bulk add** (`create-group-tanding.edge` / `create-group-seni.edge`):
- `<form method="POST" action="{{ route('PesertaController.saveGroup', {type}) }}">` / `saveSeniGroup`; `csrfField()`; hidden `type`; `select[name=kontingen]` (empty-value placeholder `Pilih Kontingen`);
- one “starter” row outside the loop: `input[name=nama]` (col-md-4), `select[name=kelas]` (tanding) or `select[name=kategori]` (seni);
- `button.btn.btn-sm.btn-dark.js-peserta-add-group-item` (tanding) / `.js-peserta-seni-add-group-item` (seni) = "Tambah" → appends a mustache-rendered copy of `#template-peserta-tanding-massal` / `#template-peserta-seni-massal` into `$(this).closest('div').find('form')` (`digisilat-admin.js:827-837`);
- submit is **outside** the form: `button.btn.btn-primary.float-end.js-peserta-add-group-submit` = "Simpan" → `$(this).closest('div').find('form').submit()` (`:839-841`);
- mustache templates (`partials/mustache.edge:1-17`, `:19-35`) contain `input#nama[name=nama][required]` + `select[name=kelas|kategori]` populated by Edge `@each` at page-render time. **The cloned rows duplicate `id="nama"`** (harmless, no label-for use).

### 3.4 Undian

`undian/tanding.edge`

| Element | Contract |
|---|---|
| Filter form | `<form>` (no action) with `select[name=kelas].form-control.js-select2.js-auto-submit[data-placeholder="Pilih Kelas"]`, empty `<option></option>` first, selected when `k.id == kelas` (`:19-24`); auto-submit on change (`digisilat-admin.js:12-14`) |
| Lock label | `@if(undian.is_locked == true)` → `<label class="col-form-label col-sm-4"><b>Undian Dikunci</b></label>` |
| Guard | everything below is inside `@if(pesilatList.length > 0)` (`:35`) |
| Buttons | `button.btn.btn-success.js-undian-export-to-excel[data-undian="{{undian.id}}"][data-url]`; `a.btn.btn-danger` → `route('UndianController.kunciUndian')?tipe=tanding&id={{undian.id}}` (hand-built query string); `button.btn.btn-primary.js-undian-undi[data-kategori="{{kelas}}"][data-type="tanding"][data-peserta-undian="{{pesilatNamaList.join(',')}}"][data-url]` |
| Table | `table.table.datatables-undian.table-full-width` → JS `pageLength: 50` (`digisilat-admin.js:29-36`); columns No(5%)\|Nama(40%)\|Kelas(20%)\|Kontingen(20%)\|Nomor Undian(15%) |
| Row data | `<tr class="js-data-peserta" data-nama data-nama-kontingen data-kontingen="{{pesilat.kontingen.id}}" data-nomor-undian="{{nomorUndian}}">`; `@set('nomorUndian', pesilat.nomor_undian != null ? pesilat.nomor_undian : "-")` (`:70`) |
| Hidden inputs | `input[name=jumlah_peserta][value='{{ jumlahPeserta }}']`; `input[name=template_bagan][value='{{{ templateBagan }}}']` — **raw JSON** |
| Bracket mount | `<div class="card-body js-bracket-wrapper"></div>` → JS appends `<div><div class='js-bracket'></div></div>`, sets `.data('jumlah')`, calls `.bracket({init, teamWidth:300})` (`:351-375`) |
| Download form | `<form class="d-none js-download-form" method="GET" action="{{route('FileController.download')}}"><input type=hidden name="filename" value=""/></form>` |

`undian/seni.edge`: same structure but `select[name=kategori]` sourced from `kategoriSeniList`, `data-kategori="{{kategori}}"`, table class **`datatables-kategori`** (not undian), row has no `data-nama-kontingen`, no bracket, no export button, lock link uses `?tipe=seni`.
`undian/bagan.edge`: `input[name=template_bagan][value='{{ templateBagan }}']` — **escaped** JSON (`&quot;`), mount `<div class="js-contoh-bagan">`; JS loops `i = 2..50`, renders 49 brackets from `/template-bagan.json` with `teamWidth: 200` (`digisilat-admin.js:391-422`).

### 3.5 Jadwal

`jadwal/tanding.edge`

| Block | Contract |
|---|---|
| Filter form | `GET route('JadwalTandingController.jadwalTanding')`, `select[name=kelas].js-select2.js-auto-submit`, first option `value="all"` = `Seluruh Kelas` |
| Bracket info | `@if(kelas && kelas != "all")` → `<div class="js-bracket-info-wrapper" data-kelas="{{kelas}}" data-url="{{route('JadwalTandingController.bracketInfo')}}">`; JS POSTs `{_csrf, kelas}` and calls `.bracket({init: data.bracketData, teamWidth:300})` (`digisilat-admin.js:852-871`) |
| Round tables | `@each(rp in rondePertandinganList)` → card with `<h4>Ronde {{rp.ronde}}</h4>` + `table.table.table-striped.datatables-pertandingan` (`ordering:false`, `digisilat-admin.js:38-45`); columns Partai(5%)\|Gelanggang(5%)\|Kelas\|Sudut Merah\|Sudut Biru\|Jenis\|Status\|Pemenang\|Alasan Kemenangan\|— ; rows only when `pertandingan.merah && pertandingan.biru` (`:59`); BYE cells when `.isBye` |
| Atur button | `.btn.btn-sm.btn-primary.js-jadwal__atur-pertandingan[data-url=…updatePartai][data-id]` when `status.name == 'BELUM_DIMULAI'`; else literal `-` |
| Reset link | `a.float-end.btn.btn-info` → `resetGelanggang` |
| Setup form | when `activeTournament.jumlah_gelanggang == 0`: `POST updateGelanggang`, `csrfField()`, `select[name=jumlah_gelanggang].js-select2` options `@each(n in [1,2,3,4])` `{{n}} gelanggang` |
| Per-gelanggang | hidden `input[name=jumlah_gelanggang]` (**read by JS** for the vex dropdown), `h4 Jumlah Gelanggang : n`, `Cetak Jadwal` link `…cetakSemuaJadwal?kelas={{kelas}}`; `@each(nomor_gelanggang in range(activeTournament.jumlah_gelanggang))` + `@set('gelanggangList', gelanggangMap[$loop.index+1])` + `@set('nomorGelanggang', $loop.index+1)` → card `Gelanggang n`, `Luncurkan Gelanggang` (`TandingController.gelanggang`), `Cetak Jadwal` (`…?kelas=&nomor_gelanggang=`), `table.datatables-kategori` with columns No Partai\|Kelas\|Sudut Merah\|Sudut Biru\|Jenis\|Status\|(Mulai/Hentikan) |
| Start button | `.btn.btn-sm.btn-info.js-gelanggang__mulai-pertandingan[data-url=…mulaiPertandingan][data-id][data-nomor-gelanggang]` or danger variant with `data-status="BELUM_DIMULAI"` when `BERJALAN` |

`jadwal/seni.edge` mirrors it: filter `select[name=kategori]` (first `all`), table No Pool... actually columns `Pool(5%)\|Kategori(5%)\|Nama\|Kontingen\|Nomor Penampil\|Status\|Nilai Akhir\|(Atur)`; `js-jadwal__atur-pertandingan-seni[data-url][data-id][data-nomor-penampil]`; reset links `resetNomorPenampil`, `resetPool`; setup form `POST updatePool` + `select[name=jumlah_pool]`; hidden `input[name=jumlah_pool]`; `@each(nomor_pool in range(...))` with `@set('poolList', poolMap[...])`; per-pool table columns `Kategori\|Nama\|Kontingen\|Nomor Penampil\|Status\|Nilai Akhir\|(Mulai)`; start button `.js-gelanggang__mulai-pertandingan-seni[data-url=…seni/jadwal/mulai-pertandingan][data-id][data-type="{{pertandingan.kategori.jenis}}"][data-nomor-pool]`. Note: the `@section('content')` closes **after** the `@if/else` (`:176`), so the setup block is inside content.

### 3.6 Rekap

`rekap/rekap-juara.edge`: `table.table.table-bordered`, `<thead>` with **bare `<th>`s** (no `<tr>`, `:15-20`); per kelas: 4 `<tr>`, first cell `<td rowspan="4">{{juara.kelas.nama}}</td>`, then columns `Juara`(1/2/3/3) + `Nama` + `Kontingen`; `@set` of `juara.rekapJuara.juara1|juara2|juara3[0]|juara3[1]`, `-` fallbacks.
`rekap/rekap-medali.edge`: two-row header (rowspan=2 No/Kontingen, per-kelas `colspan="3"` then E/P/PG, then E/P/PG/Total); body loops kontingen × kelas with `@set('kelasEmas', rekapMedali.rekapList[k.id].jumlahPerKelas[kelas.kelas_id]['emas'])` etc (`:43-45`), then totals (`:50-53`); `@set('k', kontingen)` then uses `k.id` because Edge cannot index with a loop variable directly in all positions (pattern verified to work).

### 3.7 Gelanggang admin pages

| Page | Table + buttons |
|---|---|
| `tanding/admin.edge` | `table.table.table-striped.datatables-pertandingan` columns No Partai\|Kelas\|Sudut Merah\|Sudut Biru\|(\`{{-- <th>Skor</th> --}}\` commented out)\|\| — with `js-gelanggang__mulai-pertandingan` per row carrying `data-aktif="{{pertandinganAktif.id}}"` `data-type="tanding"`; second “Pertandingan Berjalan” table (No Partai\|Kelas\|Merah\|Biru) + `button.btn.btn-success.js-gelanggang__pengumuman-pemenang[data-pertandingan][data-url]`; “Halaman” table loops `@each(h in halaman)` with `@set('h_lower', lowerCase(h.name))` and `a[target=_blank][href=route('TandingController.halaman',{nomor_gelanggang,halaman:h_lower})]{{h.label}}` |
| `seni/admin.edge` | `table…datatables-pertandingan` columns Kategori(5%)\|Nama\|Kontingen\|Nomor Penampil\|Status\|Nilai Akhir\|(Mulai/Hentikan) with `js-gelanggang__mulai-pertandingan-seni[data-aktif][data-url][data-id][data-nomor-pool]`; “Pertandingan Berjalan” table; “Halaman” table → `route('SeniController.halaman',{nomor_pool,halaman:h_lower})`; no Pengumuman button |

### 3.8 `public/js/digisilat-admin.js` ↔ pages (the selector contract)

Eight IIFEs, each shaped `(function(){ $(function(){ … }) })(jQuery)`; bindings are delegated (`$(document).on`) except where marked “direct”.

| # | Lines | Selector / trigger | Page(s) | Behaviour | AJAX / payload |
|---|---|---|---|---|---|
| 1 | `4-8` | `$('.wrapper').data('csrf')` else `$('input[name="csrf"]')` | all admin | sets global `window._csrf` | — |
| 2 | `10` | `.js-select2` | undian, jadwal, jadwal-seni, setup forms | `select2()` init | — |
| 3 | `12-14` | `.js-auto-submit` `change` | same | submits closest form | GET form |
| 4 | `16-19` | `#datatables-turnamen` | tournament/index | DataTable `{responsive:true,lengthChange:false}` | — |
| 5 | `21-27` | `.datatables-kategori` (each) | kategori/index, peserta/*, jadwal tables, seni/admin | DataTable | — |
| 6 | `29-36` | `.datatables-undian` | undian/tanding | DataTable + `pageLength:50` | — |
| 7 | `38-45` | `.datatables-pertandingan` | jadwal/tanding, jadwal/seni, tanding/admin, seni/admin | DataTable + `ordering:false` | — |
| 8 | `47-59` | `ajaxAndReload(url,id)` | helper | POST then `location.reload()` | `{_csrf, id}` |
| 9 | `61-72` / `218` | `.js-turnamen-activate` | tournament/index | vex.confirm `Yakin ingin mengaktifkan turnamen ?` → POST | `{_csrf,id}` |
| 10 | `74-85` / `219` | `.js-turnamen-delete` | tournament/index | vex.confirm `Yakin ingin menghapus turnamen ?` | `{_csrf,id}` |
| 11 | `87-107` | `toTypeName()` | kategori | maps `KONTINGEN/SENI/KELAS/JABATAN` → display names | — |
| 12 | `109-128` / `220` | `.js-kategori-create` | kategori/index | `vex.dialog.open` with `input` = hidden `type` + `input[name=nama][required]`, buttons `Simpan`/`Kembali` | POST `{id:null,nama,type,_csrf}` |
| 13 | `146-166` / `221` | `.js-kategori-edit` | kategori/index | reads `$(this).data()` (`id`,`url`,`nama`) + type from **closest `.card` → `.js-kategori-create`**; vex edit dialog | POST `{id,nama,type,_csrf}` |
| 14 | `168-191` / `222` | `.js-kategori-delete` | kategori/index | vex.confirm + type lookup as above | POST `{id,type,_csrf}` |
| 15 | `193-216` / `223` | `.js-peserta-delete` | peserta/{tanding,seni,official} | vex.confirm `Yakin ingin menghapus data ?` | POST `{type: data-tipe, id, _csrf}` |
| 16 | `225-232` | `.js-tournament-change-image` (direct `.click`) | tournament/edit | empties closest `<div>`, injects file input named from `data-name`, label from `data-label` | — |
| 17 | `243-289` | `.js-undian-undi` (direct click) | undian/{tanding,seni} | `data.pesertaUndian.split(',')`; `vex.dialog.open` with `contentClassName:'vex-undian-wrapper '`, `unsafeMessage` slot-machine `.undian-box.undian-nama`, `afterOpen` sets 40 ms `setInterval` toggling a random name | POST `{kategori, _csrf, type}`; button label `Draw` |
| 18 | `300-310` | `String.prototype.includes` polyfill | all | — | — |
| 19 | `312-321` | `.js-data-peserta` (each) | undian/* | collects jQuery `.data()`; skips `nomorUndian === "-"` | — |
| 20 | `323-344` | bracket replace | undian/tanding | maps `"…Undian:N"` team labels → `"nama \| kontingen"` using `nomorUndian` | — |
| 21 | `351-377` | `input[name=jumlah_peserta]`, `input[name=template_bagan]`, `.js-bracket-wrapper` | undian/tanding | parses JSON, `brackets[jumlahPeserta].data.teams`, injects `<div><div class="js-bracket">`, `.bracket({init,teamWidth:300})` | GET `/template-bagan.json` not needed here |
| 22 | `379-422` | `.js-contoh-bagan` | undian/bagan | XHR GET **`/template-bagan.json`**, renders 49 brackets (`i=2..50`) `teamWidth:200`, each prefixed `.js-bracket-name` `"Bracket i : "` | — |
| 23 | `442-464` | `.js-gelanggang__mulai-pertandingan(-seni)` presence | tanding/admin, seni/admin, jadwal/* | creates `io({query:{type,name:'gelanggang',pertandinganId}})` (socket details: see `05-realtime.md`) | — |
| 24 | `466-478` | `.js-turnamen-generate-jadwal` | layout sidebar CTA | `swal({title:"Perhatian",text:"Apabila Jadwal Telah Dibuat Maka Undian Sudah Tidak Bisa Diubah",icon:"warning",buttons:["Cancel","Buat"]})` then `location.href = data-url` | — |
| 25 | `480-533` | `.js-jadwal__atur-pertandingan` | jadwal/tanding | vex dialog “Atur Nomor Partai dan Nomor Gelanggang”, options built from `input[name=jumlah_gelanggang]`, inline `<style>` for `.vex-custom-field-wrapper` | POST `{_csrf,id,nomor_gelanggang,nomor_partai}` |
| 26 | `535-589` | `.js-jadwal__atur-pertandingan-seni` | jadwal/seni | vex “Atur Nomor Pool”, `nomor_penampil` prefilled from `data-nomor-penampil`, options from `input[name=jumlah_pool]` | POST `{_csrf,id,nomor_pool,nomor_penampil}` |
| 27 | `591-613` | `.js-gelanggang__mulai-pertandingan` | tanding/admin, jadwal/tanding | `data.status/aktif/nomorGelanggang`; after POST emits socket `refresh-pertandingan` then reload | POST `{_csrf,id,nomor_gelanggang,status}` |
| 28 | `615-637` | `.js-gelanggang__mulai-pertandingan-seni` | seni/admin, jadwal/seni | same with `nomor_pool` | POST `{_csrf,id,nomor_pool,status}` |
| 29 | `721-770` | `.js-gelanggang__pengumuman-pemenang` | tanding/admin, tanding/dewan | fills `#modalPengumumanPemenang` `select[name=sudut]` from `window.sudut`, `select[name=alasan_kemenangan]` from `window.alasanKemenangan`; on change of alasan == `Menang Angka` renders `#menangAngkaTemplate` via Mustache then GET `/pertandingan/get-nilai?pertandingan_id=…` and appends `#juriSeriTemplate` per `data.juri_seri[]` into `.angka-seri` (removes `d-none`); finally `$modal.modal('show')` | GET `/pertandingan/get-nilai` |
| 30 | `780-808` | `.js-undian-export-to-excel` | undian/tanding | `swal` loading; POST → `{filename}` → sets `.js-download-form input[name=filename]` and submits | POST `{_csrf,id}` |
| 31 | `827-841` | `.js-peserta-add-group-item`, `.js-peserta-seni-add-group-item`, `.js-peserta-add-group-submit` | create-group-* | Mustache-render row template into form; submit button outside form triggers `.submit()` | — |
| 32 | `852-871` | `.js-bracket-info-wrapper` (each) | jadwal/tanding | POST `{_csrf,kelas}`; `.bracket({init:data.bracketData,teamWidth:300})` | POST bracket-info |

**jQuery `data-*` → JS key mapping (must be preserved exactly):** `data-url→url`, `data-id→id`, `data-type→type`, `data-tipe→tipe`, `data-nama→nama`, `data-label→label`, `data-undian→undian`, `data-peserta-undian→pesertaUndian`, `data-kategori→kategori`, `data-kelas→kelas`, `data-nomor-gelanggang→nomorGelanggang`, `data-nomor-pool→nomorPool`, `data-nomor-penampil→nomorPenampil`, `data-nomor-undian→nomorUndian`, `data-nama-kontingen→namaKontingen`, `data-aktif→aktif`, `data-status→status`, `data-state→state`, `data-juri→juri`, `data-ronde→ronde`, `data-sudut→sudut`, `data-jurus→jurus`, `data-nilai→nilai`, `data-hukuman→hukuman`, `data-waktu→waktu`, `data-value→value`, `data-poin→poin`, `data-poin-string→poinString`, `data-indikator→indikator`.

**Global JS that templates must define:** `window.sudut = ["Merah","Biru"]`, `window.alasanKemenangan = ["Menang Angka","Menang Teknik","Menang Mutlak","Menang W.M.P","Menang Undur Diri","Menang Diskualifikasi"]` — defined inline in `layouts/pertandingan.edge:43-52` and `layouts/gelanggang.edge:48-56` (different whitespace!). `window._csrf` is set by admin JS itself.

**Libraries used directly by admin JS:** jQuery (required), `vex.dialog` (confirm/open/buttons.YES/NO), `swal` (sweetalert 1.x API: `.then`, `buttons`, `showLoading`), `Mustache.render/parse`, `_` (underscore: `_.each`, `_.map`, `_.find`), `$.fn.bracket`, `$.fn.select2`, `$.fn.DataTable`, `$.fn.modal`, `io` (socket.io). `bootbox` is loaded but **never called** (dead include, keep for byte-parity or drop from asset list only with sign-off).

---

## 4. Live-scoring pages (`tanding/*`, `seni/**`)

### 4.1 Stack

- **Layout:** `layouts/pertandingan.edge` — Bootstrap 3 (`/pertandingan/lib/bootstrap.min.css`), `application.css`, `helper.css`, `sticky-footer-navbar.css`, `/pertandingan/dist/css/custom.css` (**missing file**), `/lib/vex.css`, `/lib/vex-theme-plain.css`, `/pertandingan/lib/confirm/jquery-confirm.min.css`, plus a `<style>` block for `.table-noborder` (whose selectors are missing commas — `:21-28` — so it never applies).
- **Head slots:** `@section('head')` wraps default head; children add `@section('module_css')` (`tanding/display.edge:2-9` adds `/pertandingan/starter-template.css` and a **CDN** `https://unpkg.com/glow-css@0.2.0/dist/css/glow.min.css`).
- **Hidden inputs** (in `<body>`, outside `content`): `pertandingan_id`, `tournament_id`, `csrf` (`:36-38`) — read by the module JS.
- **Inline globals:** `window.sudut`, `window.alasanKemenangan` (`:42-53`).
- **Script order:** jquery → bootstrap → `js/jquery.dataTables.min.js` → `js/dataTables.bootstrap4.min.js` → `/lib/select2.min.js` (**missing under /pertandingan** — the path used is `/lib/select2.min.js` so it resolves from `public/lib`) → socket.io → html2canvas → underscore → dayjs + id locale → `common/utils.js` → `common/socketEvent.js` → `common/model.js` → `common/globals.js` → `helpers.js` (**0-byte file**) → jquery.serialize-object → vex → confirm → mustache → `js/digisilat-admin.js` → `@section('module_js')`.
- **Timers:** all 8 timer/display pages load `/pertandingan/lib/easytimer.min.js` then a module script; clock DOM is `<div class="lead js-timer-clock …"></div>`; only `tanding/timer.edge` loads easytimer (`:80`).

### 4.2 `tanding/dewan.edge` (printable scoresheet)

| Region | Lines | DOM contract |
|---|---|---|
| Header | `7-27` | `#nama-turnamen`, `#tempat-turnamen`, `#waktu-turnamen` inside `<h4><b>`; logos 150×150 when set |
| Meta | `40,45` | `.js-data-pertandingan__kelas-gender`, `.js-data-pertandingan__nomor-partai` |
| Names | `57,62,73,78` | `.js-data-pertandingan__merah-nama`, `__merah-kontingen`, `__biru-nama`, `__biru-kontingen` |
| Juri grid | `85-229` | `table.tanding-admin.table.table-bordered.text-center`; header rows: `JURI` rowspan 3, `Babak I/II/III` colspan 6, per side `Merah`/`Biru` colspan 3, sub-headers `Nilai\|Jatuhan\|Hukuman` ×6 |
| Cells | `124-227` | 5 juror rows × 18 cells: `<td class="js-nilai-pertandingan" data-tipe="{nilai\|jatuhan\|minus}" data-juri="1..5" data-ronde="{1,2,3}" data-sudut="{merah,biru}">` → **130 cells** |
| Totals | `232-311` | header `RONDE` + `Juri 1..5` × `Merah/Biru`; 3 round rows + `Total` row; cells `data-tipe="total" data-ronde="{1,2,3,total}"` |
| Date | `320` | `.js-current-date` (JS writes `"  " + date`) |
| Winner | `325-347` | `.js-pemenang__sudut`, `__nama`, `__kontingen`, `__alasan` (`.js-pemenang__point` is written by `tanding-admin.js:57` but **has no element** → no-op) |
| Signatures | `351-373` | 5 `<th>JURI n</th>` + blank row; `KETUA PERTANDINGAN` + underscores |
| Actions | `380-391` | hidden unless `request_params.for_printed`; `#admin_pertandingan_baru.btn.btn-success.js-gelanggang__pengumuman-pemenang[data-pertandingan][data-url]`, `button.btn.btn-white.js-dewan-tanding__save-pdf`; `<form hidden name="export-pdf-form" method="POST" action=…exportToPdf>` + `csrfField()` + `input[name=printed_url][value="{{current_url}}?for_printed=1"]` |
| Modal (inline copy) | `393-461` | `#modalPengumumanPemenang` (same ids/fields as `partials/pengumuman.edge`), `#menangAngkaTemplate`, `#juriSeriTemplate` |
| Module JS | `463-465` | `/pertandingan/assets/js/modul/tanding-admin.js` |

### 4.3 `tanding/juri.edge` (juror keypad)

| Region | Lines | Contract |
|---|---|---|
| Juror select persistence | `6-8` | hidden `input[name=nomorJuri][value="{{request_params.nomor_juri}}"]` |
| Live ids | `26-27` | `#remot_nomor_juri`, `#remot_ronde` (written by `tanding-juri.js`) |
| Header cells | `59,62` | `{{pertandingan.merah.nama}} / {{…kontingen.nama}}`, biru mirrored (unguarded chains → `undefined` text if null) |
| Score table | `66-110` | 3 round rows: merah `data-indikator={poin,minus,total}`, biru mirrored; roman numerals `I/II/III`; last row `.js-tanding-juri__nilai-total[data-sudut]` colspan 3 |
| Buttons | `114-287` | `.js-tanding-juri-tombol[data-indikator={plus,minus}][data-sudut={merah,biru}][data-poin][data-poin-string]` ×20; `.js-tanding-juri-tombol-hapus[data-sudut]` ×2; `#vNext`/`#vBack` (hidden, **`vBack` duplicated** at 194 & 254); `.js-tanding-juri__finish` |
| Modal | `288-324` | `#modalJuri`; `form[name=form-juri]`; 5 `.radio.tanding-juri-radio > label > input[type=radio][name=nomor-juri][value=1..5]`; `.js-tanding-juri-modal-submit` |
| Module JS | `327-329` | `tanding-juri.js` |

### 4.4 `tanding/timer.edge`

| Item | Lines |
|---|---|
| Title | `Kontrol  Dan Timer Tanding` (note double space), `Timer Tanding<br>` |
| Clock | `.js-timer-clock` with `style="font-size:70px;display:none;"` |
| Buttons | `.js-timer-start`, `.js-timer-stop`, `.js-timer-reset`; presets `.js-timer-add[data-time="120\|60\|30\|10\|300"]`; manual `input[name="waktu-timer"][type=number][min=0][max=3600]` + `.js-timer-set` |
| Round control | `#counterRonde` (green `bg-success`, initial `0<br>`), `.js-tanding-kontrol__modify-ronde[data-angka="1\|-1"]` |
| Bug | extra `</div>` at `:77` (23 opens / 24 closes) — browsers ignore; keep for byte parity |
| Module JS | easytimer + `tanding-timer.js` |

### 4.5 `tanding/display.edge`

| Region | Lines | Contract |
|---|---|---|
| Header | `19,22,24,27` | logo imgs; `<h1>{{tournament.nama}}</h1>`; `<h3>{{pertandingan.kelas.nama}}</h3>` |
| Names/poin | `35-48` | `th.sisi-merah.display-name[data-indikator-merah="true"]` containing `.js-tanding-display-merah-nama` + `-kontingen`; poin cells `.js-tanding-display-poin-merah` / `-biru`; mirrored `sisi-biru` |
| Juri header | `56-74` | `BABAK` + `JURI 1..5`; per-juror `td[data-indikator-merah][data-juri]` (red bg) and `td[data-indikator-biru][data-juri]` (`bg-primary`) |
| Matrix | `77-129` | rows 1-3 + TOTAL; each row has `.js-tanding-display-ronde[data-ronde]` then 10 cells `.js-tanding-display__nilai[data-ronde][data-juri][data-sudut]` with `sisi-merah`/`sisi-biru`; TOTAL row uses `sisi-total` |
| Timer | `138` | `.js-timer-clock` font-size 80px |
| Module CSS | `2-9` | starter-template + unpkg glow.css |
| Module JS | `143-145` | easytimer + `tanding-display.js` (adds/removes classes `sisi-merah\|sisi-biru\|sisi-total`, `glow-img-primary\|glow-img-danger`, writes `.js-timer-clock`, `.js-tanding-display-ronde`) |

### 4.6 Seni live pages

All 12 share `layouts/pertandingan.edge`. Classes are **namespaced per discipline** (`js-tunggal-*`, `js-ganda-*`, `js-regu-*`) and the module JS is discipline-specific, so the rewrite must not “unify” them.

| Page | Distinct structure |
|---|---|
| `seni/tunggal/juri.edge` | Navbar brand `DigiSilat TGR \| Tunggal`; 14-jurus table split 7+7 (`.js-tunggal-juri__display-jurus[data-jurus=1..14]`, `.js-tunggal-juri__skor-jurus[data-jurus]`); value boxes `.js-tunggal-juri__nilai-kebenaran`, `__nilai-kemantapan` (+`__display-nilai-kemantapan` header `Kemantapan (50-60)`), `__nilai-hukuman`, `__nilai-total`; punishment strip `.js-tunggal-juri__display-hukuman[data-hukuman=keluar-garis\|mengeluarkan-suara\|senjata-lepas\|salah-pakaian\|faktor-waktu]` with literal `X -5` cells; keypad `data-value=0..9` (`.js-tunggal-juri__input`), `.js-tunggal-juri__minus`, `__up-jurus`, `__input-kemantapan`, `__input-hukuman[data-hukuman][data-waktu]` (`KG/SP/MS/SL/W-5/W-10`), `__input-enter/clear/dis`, `__finish` (SELESAI), `__keterangan` (`data-target="#modal1"`), `__hapus-hukuman`; modals `#modal1`, `#modalDis`, `#konfirmDis`, `#modalAwal` (`.js-tunggal-juri__select-nomor-juri` 1-5 + `.js-tunggal-juri__connect`) |
| `seni/tunggal/dewan.edge` | Header fields contain **server values** (`.js-admin-tunggal__pool`, `__nomor-penampil`, `__nama-penampil`, `__kontingen`); 5×14 grid `.js-tunggal-admin__nilai[data-juri][data-jurus=1..14\|total]`; `.js-tunggal-admin__hukuman[data-juri]`, `__kemantapan`, `__display-nilai-total` (header) + `__nilai-total`, summary `.js-tunggal-admin__total-nilai`; `.js-current-date`; buttons `.js-seni-pengumuman-skor`, `.js-dewan-tanding__save-pdf`; export form (printed_url ← `current_url`, **not passed by SeniController** → value is `?for_printed=1`) |
| `seni/tunggal/display.edge` | `.js-tunggal-display__nomor-juri[data-juri]`, `__nilai-kebenaran`, `__nilai-kemantapan`, `__nilai-hukuman`, `__nilai-total`, hidden `.__pengumuman` row + `.__pengumuman-juri`; bottom: `TUNGGAL` panel (`.js-tunggal-display__pool`, `.__kontingen`), `.js-timer-clock` (100px), `table.js-tunggal-display__tabel-total` with `.total-skor` cell (initial `100`) |
| `seni/tunggal/timer.edge` | Title `Kontrol  Dan Timer Tunggal`; RESET/START/PAUSE only |
| `seni/ganda/juri.edge` | Navbar `Digital Scoring TGR \| Ganda`; single row `.js-ganda-juri__display[data-tipe=teknik-serang-bela\|kekompakan\|penghayatan\|hukuman\|total]` (headers with ranges) and `.js-ganda-juri__display-skor[data-tipe]` (`=`/`+` separators); punishment strip `.js-ganda-juri__nilai-hukuman[data-hukuman=keluar-garis\|senjata-jatuh\|senjata-tidak-jatuh\|senjata-diluar-arena\|senjata-tidak-sesuai\|faktor-waktu]`; keypad `.js-ganda-juri__input[data-value]`, `.js-ganda-juri__set-state[data-state=teknik-serang-bela\|kekompakan\|penghayatan]` (`N. TSB`, `N. KMN`, `N. PGN`), `__input-hukuman`, `__input-enter/clear`, ids `#inputPGN`, `#vButtonKG`, `#vButtonSJ`, `#vButtonDis`, `__hapus-hukuman`, `__finish`; modals `#modal1`, `#modalDis`, `#konfirmDis`, `#modalAwal` |
| `seni/ganda/dewan.edge` | `.js-data-pertandingan__pool`, `__nomor-penampil`, `__kontingen` (**empty in HTML**), `.daftar-nama-pesilat` (empty, filled by JS); tables: Teknik Serang Bela `.js-nilai__nilai-serang-bela[data-juri]`; Kemantapan `.js-nilai__nilai-kemantapan`; Penghayatan `.js-nilai__nilai-penghayatan`; Hukuman 7 columns `.js-hukuman__keluar-garis\|senjata-jatuh\|senjata-tidak-jatuh\|senjata-diluar-arena\|senjata-tidak-sesuai\|w-5\|w-10[data-juri]` (cells contain `<span>0</span> X -5`) + `.js-hukuman__nilai-hukuman`; totals `.js-nilai__display-total` (header) / `.js-nilai__nilai-total`; `#total-nilai`; `.js-current-date`; actions + export form as tunggal |
| `seni/ganda/display.edge` | `.js-ganda-display__nomor-juri`, `.js-ganda-display__nilai[data-nilai=teknik-serang-bela\|kekompakan\|penghayatan]`, `__nilai-hukuman`, `__nilai-total`, hidden `.__pengumuman` row; `GANDA` panel (`.pool` literal text + `.kontingen` **empty**), timer 110px, `.js-ganda-display__tabel-total` (`.skor` = 100) |
| `seni/ganda/timer.edge` | `Kontrol  Dan Timer Ganda`; RESET/START/PAUSE |
| `seni/regu/juri.edge` | Navbar `Digital Scoring TGR \| Regu`; 12 jurus `.js-regu-juri__display-jurus` / `__skor-jurus[data-jurus=1..12]`; values `.js-regu-juri__nilai-kebenaran`, `__nilai-kekompakan` (+`__display-kekompakan` header `Kekompakan`), `__nilai-hukuman`, `__nilai-total`; punishment strip `.js-regu-juri__hukuman[data-hukuman=keluar-garis\|mengeluarkan-suara\|salah-pakaian\|faktor-waktu]`; keypad `.js-regu-juri__input[data-value]`, `__input-minus`, `__up-jurus`, `__set-kekompakan` (`N. KMN`), `__input-hukuman`, `__input-enter/clear/dis`, `__hapus-hukuman`, `__finish`; modals use **class selectors**: `.js-regu-juri__modal-keterangan` (`data-target=".js-regu-juri__modal-keterangan"`), `.js-regu-juri__modal-awal`, plus `#modalDis`, `#konfirmDis`; `#vButtonSelesaiDis` |
| `seni/regu/dewan.edge` | `.js-data-…` absent; server values inline (`#pool`, `#nomor-penampil`, `.daftar-nama-pesilat`, `#kontingen`); 12-jurus 5×12 grid `.nilai-kebenaran[data-juri][data-jurus]` + `.nilai-kebenaran-total[data-juri]`; hukuman 6 columns `.keluar-garis\|salah-pakaian\|mengeluarkan-suara\|senjata-lepas\|w-5\|w-10` + `.nilai-hukuman`; `.nilai-kekompakan`, `.display-total` (header) / `.nilai-total`, `.total-nilai`; `.js-current-date`; actions + export form |
| `seni/regu/display.edge` | `.js-regu-display__nomor-juri`, `__nilai[data-tipe=kebenaran\|kekompakan\|hukuman\|total]`, hidden `.__pengumuman`, `REGU` panel (`.pool`, `.kontingen` filled), timer 110px, `.__tabel-total` (`.skor`) |
| `seni/regu/timer.edge` | `Kontrol  Dan Timer Regu`; RESET/START/PAUSE |
| `seni/jadwal.edge` | static print table: `#container > #printed.printed-container-15`, `h5 Pool {{nomor_pool}}`, `table.table-bordered` with `Kategori\|Nama\|Kontingen\|Nomor Penampil`, `font-size:10px`, `@section('module_js')` empty |

**CSS that these pages depend on**

| Class | Defined in |
|---|---|
| `.sisi-merah` (white on red), `.sisi-biru` (white on `#337ab7`), `.sisi-total` (white on dimgrey) | `public/pertandingan/assets/css/application.css:91-103` |
| `table.tanding-admin.table-bordered > tbody > tr > td {border:1px solid black}` | `application.css:87-89` |
| `.printed-container-15`, `.printed-container`, `.f-9/10/13/15/16`, `.v-middle`, `.mt-min-30`, `.mb-20`, `.list-nama-pesilat`, `.kolom-skor-tertinggi/terendah` | `application.css` |
| `.p-r-5` etc. | `public/pertandingan/assets/css/helper.css` |
| `.table-borderless`, `.bg-primary`, `.bg-success`, grid classes | `public/css/app.css` (**Bootstrap 5** — note: this file is NOT loaded on `layouts/pertandingan` pages; only `layouts/layout` & `layouts/gelanggang` load it) |
| `.glow-img-primary`, `.glow-img-danger` | **nowhere in repo** — come from the unpkg `glow-css` CDN link in `tanding/display.edge:6` |
| `.display-name`, `.html-content` | **nowhere in repo** — no-op classes |
| `.undian-box`, `.undian-box-wrapper`, `.undian-nama`, `.dialog-undian`, `.table-full-width`, `.turnamen-active-text` | `public/css/digisilat-admin.css:1-39` |

---

## 5. Assets referenced by templates

### 5.1 `layouts/layout.edge` (admin/public)

| Order | Emitted tag | Path | Exists? | Size |
|---|---|---|---|---|
| css 1 | `{{ style('lib/odometer-master/themes/odometer-theme-plaza.css') }}` | `/lib/odometer-master/themes/odometer-theme-plaza.css` | ✅ | 4 003 |
| css 2 | `{{ style('css/app') }}` | `/css/app.css` | ✅ | 413 697 |
| css 3 | `{{ style('css/digisilat-admin') }}` | `/css/digisilat-admin.css` | ✅ | 582 |
| css 4 | `{{ style('lib/vex') }}` | `/lib/vex.css` | ✅ | 2 286 |
| css 5 | `{{ style('lib/vex-theme-plain') }}` | `/lib/vex-theme-plain.css` | ✅ | 5 788 |
| css 6 | `{{ style('lib/select2.min') }}` | `/lib/select2.min.css` | ✅ | 15 823 |
| css 7 | `{{ style('lib/jquery.bracket.min') }}` | `/lib/jquery.bracket.min.css` | ✅ | 5 066 |
| icon | static | `/img/icons/icon-48x48.png` | ✅ | 1 662 |
| js 1 | `{{ script('js/app.js') }}` | `/js/app.js` | ✅ | 1 642 104 |
| js 2 | `{{ script('lib/jquery-3.5.1.min.js') }}` | `/lib/jquery-3.5.1.min.js` | ✅ | 89 476 |
| js 3 | sweetalert | `/lib/sweetalert.min.js` | ✅ | 40 808 |
| js 4 | bootbox | `/lib/bootbox.min.js` | ✅ | 15 510 |
| js 5 | datatables bundle | `/js/datatables.js` | ✅ | 1 000 120 |
| js 6 | vex | `/lib/vex.combined.min.js` | ✅ | 17 909 |
| js 7 | select2 | `/lib/select2.min.js` | ✅ | 72 443 |
| js 8 | odometer | `/lib/odometer-master/odometer.min.js` | ✅ | 10 264 |
| js 9 | bracket | `/lib/jquery.bracket.min.js` | ✅ | 25 755 |
| js 10 | underscore | `/lib/underscore-min.js` | ✅ | 19 358 |
| js 11 | **hard-coded** `<script src="/pertandingan/socket.io.min.js">` | `/pertandingan/socket.io.min.js` | ✅ | 64 273 |
| js 12 | `{{ script('lib/mustache.min.js') }}` | `/lib/mustache.min.js` | ✅ | 11 790 |
| js 13 | digisilat-admin | `/js/digisilat-admin.js` | ✅ | 26 249 |
| inline | `vex.defaultOptions.className = 'vex-theme-plain'` | — | — | — |

### 5.2 `layouts/gelanggang.edge`

Same CSS list as 5.1 but **hand-written `<link href=…>`** (no `style()`): `/lib/odometer-master/themes/odometer-theme-plaza.css`, `/css/app.css`, `/css/digisilat-admin.css`, `/lib/vex.css`, `/lib/vex-theme-plain.css`, `/lib/select2.min.css`, `/lib/jquery.bracket.min.css`; JS: `/js/app.js`, `/lib/jquery-3.5.1.min.js`, `/lib/bootbox.min.js`, `/js/datatables.js`, `/lib/vex.combined.min.js`, `/lib/select2.min.js`, `/lib/odometer-master/odometer.min.js`, `/lib/jquery.bracket.min.js`, `/lib/underscore-min.js`, `/pertandingan/socket.io.min.js`, `{{ script('lib/mustache.min.js') }}`, `/js/digisilat-admin.js`, inline vex default. **No sweetalert** here (so `swal` would be undefined on gelanggang pages — the only swal call there is `.js-turnamen-generate-jadwal`, which does not exist on these pages).

### 5.3 `layouts/pertandingan.edge` (+ per-page module assets)

| Asset | Referenced from | Exists? |
|---|---|---|
| `/pertandingan/lib/bootstrap.min.css` | layout `:12` | ✅ |
| `/pertandingan/assets/css/application.css` | `:13` | ✅ |
| `/pertandingan/assets/css/helper.css` | `:14` | ✅ |
| `/pertandingan/sticky-footer-navbar.css` | `:15` | ✅ |
| `/pertandingan/dist/css/custom.css` | `:16` | ❌ **missing** (404) |
| `/lib/vex.css`, `/lib/vex-theme-plain.css` | `:17-18` | ✅ |
| `/pertandingan/lib/confirm/jquery-confirm.min.css` | `:19` | ✅ |
| `/pertandingan/starter-template.css` | `module_css` on 6 pages | ✅ (96 B) |
| `https://unpkg.com/glow-css@0.2.0/dist/css/glow.min.css` | `tanding/display.edge:6` | external CDN (**offline → page loses glow classes**) |
| `/favicon.ico` | layout `:9-10` | ❌ **missing** (404) |
| `/pertandingan/lib/jquery.min.js` etc. | layout `:54-72` | all ✅ except `/pertandingan/lib/select2.min.js` (❌) and `/pertandingan/lib/vex.combined.min.js` (❌) — but layout actually references `/lib/select2.min.js` and `/lib/vex.combined.min.js`, which exist |
| `/js/jquery.dataTables.min.js`, `/js/dataTables.bootstrap4.min.js` | `:56-57` | ✅ |
| `/pertandingan/lib/easytimer.min.js` | 8 timer/display pages | ✅ |
| `/pertandingan/assets/js/modul/tanding-{admin,timer,display,juri}.js` | `tanding/*` | ✅ 5 215 / 3 764 / 9 434 / 4 059 |
| `.../tunggal-{juri,admin,timer,display}.js` | `seni/tunggal/*` | ✅ 12 509 / 4 757 / 2 918 / 9 224 |
| `.../ganda-{juri,admin,timer,display}.js` | `seni/ganda/*` | ✅ 9 566 / 5 091 / 2 914 / 8 701 |
| `.../regu-{juri,admin,timer,display}.js` | `seni/regu/*` | ✅ 12 346 / 6 103 / 2 912 / 8 655 |
| `/pertandingan/helpers.js` | layout `:68` | ✅ but **0 bytes** |
| `/template-bagan.json` | `digisilat-admin.js:382` (XHR) | ✅ 38 260 |
| `/pertandingan/socket.io.min.js` | layouts | ✅ 64 273 |

**Render-order rule (must be identical):** jQuery must load before every `$.fn` plugin; `vex` before any page that calls `vex.*`; `mustache` before `digisilat-admin.js`; `select2` before `digisilat-admin.js` (init on DOM ready); `underscore` before `digisilat-admin.js` (used at load in bracket block) and before `pertandingan/common/*.js`; `digisilat-admin.js` **last** (its `$(…ready)` blocks assume the above). On live pages, `digisilat-admin.js` is loaded **after** the per-page module scripts are declared but before `module_js` executes — because `@section('module_js')` emits after it, page modules run last.

---

## 6. What “UI stays the same” means, concretely

### 6.1 Byte-level contracts (must match)

| Contract | Examples |
|---|---|
| Document skeleton | `<!DOCTYPE html>`, `<html lang="en">` (admin) / `<html>` (pertandingan), `<meta charset="utf-8">` first in `<head>` |
| Title strings | `DigiSilat - Administrasi Pertandingan` (admin), `Digisilat - {{ title }}` (pertandingan; renders `Digisilat - `) |
| Every `class=` token | e.g. `wrapper`, `sidebar`, `sidebar-nav`, `sidebar-item`, `sidebar-header`, `sidebar-cta`, `main`, `content`, `navbar-bg`, `turnamen-active-text`, `card`, `card-header`, `card-body`, `card-title`, `table`, `table-striped`, `table-bordered`, `table-full-width`, `datatables-*`, `btn.btn-sm.btn-*`, `badge.bg-success`, `float-end`, `form-control`, `form-label`, `col-md-*`, `mb-3`, `print…`, `tanding-admin`, `sisi-*`, `js-*` |
| Every `id=` | `#sidebar`, `#datatables-turnamen`, `#modalPengumumanPemenang`, `#menangAngkaTemplate`, `#juriSeriTemplate`, `#template-peserta-tanding-massal`, `#template-peserta-seni-massal`, `#counterRonde`, `#remot_nomor_juri`, `#remot_ronde`, `#modalJuri`, `#modal1`, `#modalDis`, `#konfirmDis`, `#modalAwal`, `#total-nilai`, `#pool`, `#nomor-penampil`, `#kontingen`, `#vBack`(×2), `#vNext`, `#vButtonKG`, `#vButtonSJ`, `#vButtonDis`, `#vButtonSelesaiDis`, `#inputPGN`, `#nama-turnamen`… |
| `data-*` names **and** their jQuery camelCase meaning | see §3.8; also `data-csrf` on `.wrapper`, `data-csrf` on `.wrapper` in gelanggang layout, `data-bs-*` (Bootstrap 5 collapses), `data-dismiss`, `data-toggle`, `data-target`, `data-backdrop`, `data-feather` |
| Form `name=` + `method` + `action` | `nama`, `tempat`, `waktu`, `type`, `kelas`, `kategoriSeni`, `jabatan`, `kontingen`, `kategori`, `jumlah_gelanggang`, `jumlah_pool`, `pertandingan_id`, `sudut`, `alasan_kemenangan`, `poin_merah`, `poin_biru`, `pemenang_juri_<n>`, `printed_url`, `nomor_partai`, `nomor_gelanggang`, `nomor_pool`, `nomor_penampil`, `filename`, `_csrf`, `pertandingan_id` (hidden, non-form) |
| Hidden CSRF mechanics | `csrfField()` output is `<input type="hidden" name="_csrf" value="…">`; `.wrapper[data-csrf]`; `layouts/pertandingan` extra `input[name=csrf]` (unused by JS but present) |
| Visible Indonesian labels | `Turnamen`, `Tempat`, `Waktu`, `Nama`, `Kelas`, `Kontingen`, `Kategori`, `Jabatan`, `Jenis`, `Simpan`, `Tambah …`, `Daftar …`, `Aktif`, `Aktifkan`, `Undi`, `Kunci Undian`, `Export To Excel`, `Cetak Jadwal`, `Luncurkan Gelanggang/Pool`, `Reset …`, `Pengumuman Pemenang`, `Export to PDF`, `Pengumuman Skor`, `Rekap Juara`, `Rekap Medali`, `Pesilat Merah/Biru`, `Pukulan`, `Hukuman`, `Nilai`, `Jatuhan`, `Babak I/II/III`, `Ronde {{n}}`, `JURI n`, `I`/`II`/`III`, `KETUA PERTANDINGAN`, `TANDA TANGAN`, `Menang Angka/Teknik/Mutlak/W.M.P/Undur Diri/Diskualifikasi`, `Merah`, `Biru`, `Pilih …`, `Seluruh Kelas`, `Seluruh Kategori`, `Tidak`, `BYE`, `-` placeholders, `Pilih Alasan Kemenangan`, button letters `KG/SP/MS/SL/SJ/STJ/STS/SJDA/W-5/W-10/ENT/CLR/DIS/N. KMN/N. TSB/N. PGN` |
| Table column sets & order | see §1 + §3.3/§3.5/§4 |
| Asset URLs & order | §5 (order matters; two listings differ in formatting only) |
| Sidebar order, section headers, CTA copy | `Turnamen`, `Manajemen Data`, `Kategori`, `Peserta`, `Tanding`, `Seni`, `Undian`, `Undian Tanding`, `Undian Seni`, `Pertandingan`, `Buat Jadwal Pertandingan`, `Buat Jadwal Seni`, `Buat`, `Rekap`, `Rekap Juara`, `Rekap Medali`, `Turnamen : <nama>`, footer `DigiSilat &copy;` |
| Inline scripts | `window.sudut`, `window.alasanKemenangan` (exact arrays/order), `vex.defaultOptions.className = 'vex-theme-plain'` |
| Whitespace *inside text nodes* that CSS preserves | e.g. `Turnamen : {{nama}}`, `" X Ganti"` (leading space), winner values prefixed by two spaces by JS (`"  " + data.sudut`) |

### 6.2 Where dynamic whitespace/ordering may differ without visual impact

| Tolerated difference | Why it’s safe |
|---|---|
| Blank lines/indentation produced by directives (`@if/@each/@set`) | Edge emits nothing for the directive line itself; any replacement may keep/trim surrounding newlines because it’s whitespace between block elements (verified: `@each` lines vanish entirely) |
| Whitespace inside `class="a b  c"` / attribute order | CSS unaffected; only affects byte-diff of the golden HTML |
| Order of independent attributes | idem |
| `selected` emitted as `selected` vs `selected=""` (template uses Edge ternary → empty string leaves trailing space: `<option value="1" >`) | Both select the option; text diff only |
| `<th>` without `<tr>` in `rekap/rekap-juara.edge:15-20` | Browsers auto-insert `<tr>`; DOM after parsing is equivalent |
| Stray `</li>` (×2) / extra `</div>` (×1) / missing spaces before attributes | Parser recovers identically; **preserve** for byte parity (cheap) |
| Number formatting | All scores are raw JS `.text()` / template values; no locale formatting anywhere. Do **not** add `toLocaleString()` |
| Ordering of `@each` collections | Comes from controllers/SQL; must keep same order (see `01-http-routes.md`) |

Non-tolerable: DOM **structure** used by JS (`closest('.card')`, `$('.wrapper').data`, `closest('div')` in bulk add), text of buttons used in selector-free flows, and the *absence* of extra wrapper elements around `js-*` nodes (`$(this).closest('div')` in `js-peserta-add-group-*` depends on the button’s parent `div`).

---

## 7. Accessibility / HTML quirks and broken bits

| # | Location | Quirk | Recommendation |
|---|---|---|---|
| 1 | `layouts/layout.edge:38,44` | two stray `</li>` (li opens 16 / closes 18) | **preserve verbatim** (parser drops them; removing = byte diff) |
| 2 | `layouts/layout.edge:78-85,94-101` | `<div class="sidebar-cta">` directly inside `<ul class="sidebar-nav">` | preserve (invalid nesting but renders) |
| 3 | `tanding/timer.edge:77` | extra `</div>` (23/24) | preserve |
| 4 | `rekap/rekap-juara.edge:14-20` | `<th>` children directly under `<thead>` (no `<tr>`) | preserve |
| 5 | `rekap/rekap-medali.edge:17-32` | two header rows with `rowspan`/`colspan` but `<th rowspan>` in row 2 without matching cell count | preserve |
| 6 | `seni/ganda/juri.edge:58` | `<tr style="=">` — invalid CSS declaration (also `tanding/display.edge:65` `data-juri="1"style=…`, `:46` `<span style="…"class=…>`) | preserve |
| 7 | `tanding/juri.edge:194,254` | duplicate `id="vBack"` | preserve (JS uses `#vNext`/`#vBack` in tanding-juri.js; first match wins) |
| 8 | `partials/mustache.edge:5,23` | duplicate `id="nama"` across two `x-tmpl-mustache` blocks | preserve (templates are inside `<script>`, not live DOM) |
| 9 | `partials/flash.edge` | dead conditional: `flash` local never shared (`session.Middleware` shares `flashMessages`; `FlashGlobals` exposes `old/flashMessage`), so no alert ever renders | **preserve as dead code** unless backend adds a `flash` local — then behavior would change. Prefer: keep template, never pass `flash` |
| 10 | `jadwal/tanding.edge:120`, `jadwal/seni.edge:97` | `range(activeTournament.jumlah_gelanggang)` returns `[0..n-1]`; loop variable unused (only `$loop.index+1` used) — works, but the loop var is misleading | preserve output; internal var name irrelevant |
| 11 | `tanding/admin.edge:113`, `seni/admin.edge:98` | `@set('h_lower', lowerCase(h.name))` used to build the URL segment; route accepts any string, so `/dewan\|/display\|/juri\|/timer` | preserve (URLs are lowercase) |
| 12 | `TandingController.halaman` | `page = 'tanding.' + params.halaman` with **no whitelist** → `/tanding/gelanggang/1/foo` = 500 | decide: replicate 500 vs 404 (out of scope for UI parity; likely handled by routes doc) |
| 13 | `seni/*/dewan.edge` | `current_url` never passed by `SeniController.halaman` (`SeniController.js:37-42`) → `printed_url` = `"?for_printed=1"` → “Export to PDF” on seni dewan pages is broken | **preserve** unless the rewrite intentionally fixes; users may rely on the PDF export failing? Safer: keep passing `current_url` absent or empty |
| 14 | `JadwalTandingController.rekapSeni` (`:187`) | renders non-existent `rekap/rekap-medali-seni` and doesn’t `return` | preserve brokenness or file a decision in the plan |
| 15 | `tanding/dewan.edge:66,73` etc. | unguarded `pertandingan.merah.nama` chains print `undefined` for byes (Edge member-chain semantics) | reproduce the exact `undefined` string, or add guards only if signed off |
| 16 | `tanding-admin.js:14,57` | queries `data-tipe='poin'` (template uses `data-tipe="nilai"` at `tanding/dewan.edge:125+`) and `.js-pemenang__point` (no such element; template has `.js-pemenang__alasan`) → those writes are no-ops | the “no-opness” is part of visible behavior (nothing changes) — keep both sides as-is |
| 17 | `tunggal-display.js` | queries `.js-tunggal-display__tabel-max` / `-min` which don’t exist (template has only `__tabel-total`) | no-op; keep |
| 18 | `seni/regu/juri.edge:361` + `public/pertandingan/assets/js/modul/regu-juri.js:22` | class is `jd-regu-juri__select-nomor-juri` (typo `jd-`) and the module JS queries the **same typo** → works, but any “cleanup” of the template breaks the juror-connect flow | **preserve both sides verbatim** |
| 19 | `layouts/pertandingan.edge:8` | `{{ title }}` never supplied → `<title>Digisilat - </title>` | preserve |
| 20 | `layouts/pertandingan.edge:20-30` | `.table-noborder` rules missing commas (invalid CSS, unintentionally applies to last selector only) | preserve CSS file |
| 21 | `layouts/layout.edge:27-28` | `<a class="sidebar-brand" href="/">` — no `aria`; nav has no `aria-label`s anywhere | preserve (a11y untouched) |
| 22 | `peserta/*` tables | no `<label>` for the search inputs DataTables injects; buttons have only `<i>` icons (no text/aria) | preserve |
| 23 | `seni/jadwal.edge` via `JadwalSeniController.lihatJadwal` (`:236-240`) | the page passes only `nomor_pool` + `pertandinganList`; `layouts/pertandingan.edge:36-37` then emits `value="undefined"` for `pertandingan_id` and `tournament_id` (and `<title>Digisilat - </title>`) | preserve (page has no JS consuming those inputs) |

---

## 8. Risks

### 8.1 Prebuilt bundles with no source

| File | Size | Risk |
|---|---|---|
| `public/js/app.js` | 1 642 104 B (webpack bundle; header `/*! For license information please see app.js.LICENSE.txt */`; license file shows flatpickr 4.6.6 + Bootstrap 5.0.0-alpha2 + AdminKit) | **Source not in repo** (`resources/` only contains `views/`). It owns sidebar collapse (`.js-simplebar`), feather icon replacement (`data-feather`), dropdowns (`data-toggle="dropdown"`). Must ship as-is; do not rebuild. |
| `public/js/datatables.js` | 1 000 120 B | jQuery+DataTables+Bootstrap4 integration bundle; `$.fn.DataTable` must behave identically (search box, paging, `responsive`). Ship as-is. |
| `public/css/app.css` | 413 697 B | AdminKit PRO 2.3.0 + Bootstrap 5.0.0-beta3. All `.col-md-*`, `.card`, `.btn-*`, `.badge`, `.sidebar-*`, `bg-primary` etc. come from here. Ship as-is. |
| `public/pertandingan/**` | ~30 files | Bootstrap 3 stack + module JS; the live pages are Bootstrap 3 while admin is Bootstrap 5. **Do not unify.** |

Implication: the Bun server must serve `/css/*`, `/js/*`, `/lib/*`, `/img/*`, `/uploads/*`, `/pertandingan/**`, `/template-bagan.json` as static files with identical paths and correct MIME types. No fingerprinting/hashing exists anywhere (no `mix()`/`assetsUrl()` with manifest — `assetsUrl` only prefixes `baseUrl`, empty here).

### 8.2 CSRF

- `config/shield.js` enables CSRF for `POST/PUT/DELETE`; `csrfField()` emits `name="_csrf"`; `csrfToken` is shared into every view (`Shield/index.js:303-308`).
- Three delivery channels must keep working: (a) hidden `_csrf` in forms (16 forms), (b) `.wrapper[data-csrf]` read by `digisilat-admin.js:4`, (c) `window._csrf` used by every AJAX payload (admin JS lines 523, 579, 602, 627, 796, 860) and `input[name="csrf"]` fallback in `layouts/pertandingan.edge:38`.
- If the rewrite changes the token shape or cookie (`XSRF-TOKEN`, `httpOnly:false`), all admin AJAX breaks *silently* (vex dialog closes, no reload).
- Also `ConvertEmptyStringsToNull` middleware exists (`app/Middleware/ConvertEmptyStringsToNull.js`) — affects empty select values in the data layer, not rendering.

### 8.3 Session-dependent rendering

| Dependency | Effect |
|---|---|
| `activeTournament` (shared by `TournamentHelper` via `Tournament.findBy('is_active',1)`) | Controls sidebar items, the “Turnamen : …” badge, jadwal/rekap visibility. With **no active tournament** (`null`) the badge is hidden, both “Buat Jadwal” CTAs show, and every page still renders. With the local entirely **absent** the badge would print `Turnamen : undefined` (bare-falsy→`''`, and `'' != null` is true — verified) — that case only happens off-middleware. |
| `activeTournament.jadwal_generated` / `jadwal_seni_generated` | Sidebar link vs “Buat Jadwal” CTA; Rekap section only when both true |
| `activeTournament.jumlah_gelanggang` / `jumlah_pool` | Setup form vs per-gelanggang/pool tables |
| `url` (per-request) | Sidebar `active` class matching (`tournament`, `kategori`, `peserta`, `/undian/…`, `/pertandingan/jadwal/…`, `/pertandingan/rekap-…`) |
| `request_params` (`request.get()`) | `for_printed` print-mode action bar, `nomor_juri` keypad prefill |
| Shield CSRF token | every form/AJAX |

### 8.4 Template-engine fidelity

Edge 1.1.4 quirks that a naive replacement (Handlebars/Nunjucks/EJS/JSX) will get wrong:
1. bare falsy → `''` but member chains → literal `undefined/null/false` (§2.3);
2. directive-only lines vanish entirely, inline directives are *not* executed;
3. `@set` mutates shared presenter data (used to make `$loop`-indexed lookups);
4. `route()` auto-names — if the rewrite uses explicit route names, all 83 `route()` calls must be remapped or kept compatible;
5. `style()/script()` auto-append extensions and emit different tag shapes than hand-written `<link>`/`<script>` (quote style, `/>`, `type="text/javascript"`);
6. `{{ }}` inside `<option selected="">` produces trailing spaces (`<option value="1" >`) that must not be “prettified” if byte-diffing.

### 8.5 External / runtime dependencies of the UI

- `https://unpkg.com/glow-css@0.2.0/dist/css/glow.min.css` (`tanding/display.edge:6`) — external; if offline the display page silently loses glow effects (classes added by `tanding-display.js`: `glow-img-primary/danger`).
- `/pertandingan/dist/css/custom.css` (404 today) and `/favicon.ico` (404 today) — keep the same 404s or add files? Adding changes bytes/resources; recommend keeping the references and not adding files unless approved.
- PDF export is server-side **Puppeteer** (`TandingController.exportToPdf`, `puppeteer.launch` + `page.pdf({landscape:true, scale:0.6})`) hitting `printed_url` itself — the rewrite needs an equivalent renderer or must keep the route; the printed DOM is the `for_printed=1` variant of `tanding/dewan`, `seni/*/dewan` (always white `#printed` container, `.printed-container-15`).
- `public/js/app.js` requires the AdminKit DOM (`#sidebar`, `.js-simplebar`, `data-feather`) to be present at load; class renames break sidebar/icon rendering.

### 8.6 Concrete rewrite checklist derived from this audit

1. Implement the Edge subset (§2.6) or vendor `edge.js@1.1.4` on Bun (recommended: wrap it rather than reimplement — semantics are the contract).
2. Keep the 46 templates as-is; only change `{{ }}`-producing helpers (`route`, `style`, `script`, `csrfToken/csrfField`, `url`, `range`, `lowerCase`) to Bun-native implementations with identical output.
3. Keep `public/js/digisilat-admin.js` and all `public/pertandingan/assets/js/modul/*.js` byte-identical; if rewritten, re-implement §3.8 selector/data contract exactly, including the no-op selectors.
4. Serve all assets at their current URLs, in the current `<script>` order, without fingerprints.
5. Golden-HTML tests: render each of the 46 views with fixture data (see `fixtures/legacy/**`) and diff against the Adonis output; normalize only the tolerances in §6.2.
6. Keep the broken bits in §7 verbatim (they are “visible behavior”): dead flash partial, unguarded `undefined` chains, duplicate ids, stray tags, 404 asset refs, dead `js-` selectors.
