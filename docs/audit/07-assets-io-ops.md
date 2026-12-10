# Audit 07 — Assets, I/O (uploads/downloads/exports/printing) and Operations

- **Repository:** `/home/agent/digisilat-adonis`
- **Branch / HEAD:** `rewrite` @ `5ab4049` ("Update Readme.md for project description")
- **Legacy stack:** AdonisJS **4.1.0** (`package.json:3-4`), Edge templates, Lucid + SQLite, Socket.IO 4
- **Audit scope:** statics, uploads, downloads, Excel/Word/PDF generation and printing, operational config/build
- **Method:** read-only inspection. No app boot, no `npm install`, no network. Binary formats inspected by unzipping `.docx`/`.xlsx`
  and by reading the (read-only) SQLite file. Nothing outside this file was written in the repo.
- **Note on numbers:** byte counts are exact (`os.path.getsize`); MiB = 1024². Directory names ending in `/` were walked recursively.

---

## 0. Executive summary (most important first)

| # | Finding | Evidence | Severity for rewrite |
|---|---------|----------|----------------------|
| 1 | `GET /file/download?filename=…` streams **any file on disk**; `filename` is unsanitised and the route has no auth. It is the download leg of the Excel export. | `app/Controllers/Http/FileController.js:5-9`, `start/routes.js:24` | **Critical** — do not port. Restrict to an export directory/token. |
| 2 | All admin routes are unauthenticated (RBAC groups commented out); exports/print pages leak participant data and let anyone spawn Chromium. | `start/routes.js:20-22,78,131`; `start/kernel.js:15-22` | **High** |
| 3 | PDF export loads a **client-supplied absolute URL** into Chromium (`printed_url`) → SSRF/DoS; no allow-list, no timeout, browser leaks on error. | `TandingController.js:153-163`, `tanding-admin.js:104-108` | **High** |
| 4 | `package.json` depends on the bogus/typosquat **`pupeteer@0.0.1`** in addition to `puppeteer@10`. | `package.json:33-34`; `package-lock.json` resolved `https://registry.npmjs.org/pupeteer/-/pupeteer-0.0.1.tgz` | **High** (supply chain), remove |
| 5 | The visual layer is **two incompatible prebuilt stacks** with **no source**: AdminKit PRO 2.3.0 + Bootstrap 5 + Font Awesome 5 (admin), Bootstrap 3.4.1 (live scoring). `public/js/app.js` is a 1.6 MB webpack bundle. | `public/css/app.css:1-11`; `public/pertandingan/lib/bootstrap.min.css:1-6`; `public/js/app.js` | **High** — must be vendored byte-identical; AdminKit PRO is commercial |
| 6 | Missing static assets cause 404s: `/favicon.ico`, `/pertandingan/dist/css/custom.css`, and Bootstrap-3 **glyphicon fonts** (CSS looks in `/pertandingan/fonts/`, fonts live in `/pertandingan/bootstrap/fonts/`). Glyphicons are actually used. | `resources/views/resources/views/layouts/pertandingan.edge:9-10,16`; `public/pertandingan/lib/bootstrap.min.css` `url(../fonts/glyphicons-*)`; `resources/views/tanding/juri.edge:171,218,225,284` | **Medium** — fix or drop in rewrite |
| 7 | `.env` is committed with `APP_KEY=` empty, `NODE_ENV=development`, and `DB_FILENAME` which the config never reads (config reads `DB_DATABASE`). | `.env:1-9`, `config/app.js:30`, `config/database.js:35` | **Medium** |
| 8 | ~**11.6 MiB of static/template bytes are orphaned** (Inter fonts 4.83 MiB; unused pertandingan 2.68 MiB; unused docx/xlsx 3.65 MiB; stale uploads 0.44 MiB). | §1.6, §3.4, §4.4 | Medium — cost, not correctness |
| 9 | Excel export only supports **2–50 participants**; the XLSX template has sheets `B_2..B_50/D_2..D_50`, and code returns `null` for other sizes. | `UndianController.js:158-167`; template workbook sheet list | Medium |
| 10 | No build step for assets, no cache-busting, no max-age, no compression in-app; 16.27 MiB `public/` is the deploy artifact. | `config/app.js:113-149`, `package.json:7-10` | Medium — set explicit Bun caching policy |

---

## 1. Static asset map

### 1.1 Totals

`public/` = **206 files, 17,057,238 B = 16.27 MiB**.

| Subtree | Files | Bytes | MiB | Purpose |
|---------|------:|------:|----:|---------|
| `public/css/` | 2 | 414,279 | 0.40 | `app.css` (AdminKit PRO 2.3.0 + Bootstrap 5.0.0-beta3 + Font Awesome 5.15.3), tiny `digisilat-admin.css` overrides |
| `public/fonts/` | 54 | 7,965,057 | 7.60 | Font Awesome 5.15.3 web fonts (15 files, 2.77 MiB) + **Inter 39 files (4.83 MiB, unreferenced)** |
| `public/img/` | 1 | 1,662 | 0.00 | `img/icons/icon-48x48.png` favicon used by admin/gelanggang layouts |
| `public/js/` | 7 | 2,810,284 | 2.68 | `app.js` (1.64 MB), `datatables.js` (1.00 MB), DataTables/bootstrap4, `digisilat-admin.js`, 2 license sidecars |
| `public/lib/` | 52 | 924,861 | 0.88 | jQuery 3.5.1, vex, select2, bootbox, sweetalert, underscore, mustache, jquery.bracket, odometer (+ odometer docs/sass/tests) |
| `public/pertandingan/` | 79 | 3,535,363 | 3.37 | **Second stack**: live-scoring Bootstrap 3.4.1 pages' assets, socket.io 4 client, html2canvas, jquery-confirm, dayjs, per-module JS |
| `public/uploads/` | 10 | 1,367,472 | 1.30 | Tournament logos written at runtime |
| `public/template-bagan.json` | 1 | 38,260 | 0.04 | Bracket definitions for the "Contoh Bagan" preview page |
| **`public/` total** | **206** | **17,057,238** | **16.27** | |
| `templates/` (not served) | 9 | 9,560,597 | 9.12 | XLSX bagan templates + DOCX jadwal templates |
| `exported/` (generated output) | 3 | 82,468 | 0.08 | Three historic bracket exports |
| `resources/views/` | 46 `.edge` | 300,630 | 0.29 | Templates that reference the assets below |

`public/fonts` split: Font Awesome `fa-*` = **2,902,957 B** (2.77 MiB, referenced by `app.css`); Inter `Inter*` = **5,062,100 B** (4.83 MiB, **no CSS references it**).

### 1.2 Directory tree (depth 2)

```
public/
├── css/           app.css (413,697), digisilat-admin.css (582)
├── fonts/         fa-{brands,regular,solid}-400.{eot,svg,ttf,woff,woff2} + Inter-*.woff/woff2 + Inter*.var.woff2
├── img/icons/     icon-48x48.png
├── js/            app.js (+ 2 LICENSE), datatables.js, digisilat-admin.js, dataTables.bootstrap4.min.js, jquery.dataTables.min.js
├── lib/           jquery-3.5.1, bootbox, sweetalert(1&2), select2, vex, mustache, underscore, jquery.bracket, promise-polyfill
│   └── odometer-master/  odometer.js/.min.js + themes/ + sass/ + docs/ + test/
├── pertandingan/  Bootstrap-3 live-scoring stack (§1.7): assets/{css,js/modul}, bootstrap/ (3.3.6 sources, unused), common/, lib/
├── uploads/       10 logo files (runtime-writable)
└── template-bagan.json
```

### 1.3 Which templates reference which files

Two admin layouts and one live-scoring layout produce nearly all asset references. `{{ style('x') }}` / `{{ script('x') }}` are Adonis 4 Edge helpers: they prepend `/` and append `.css`/`.js` unless already present.

**`resources/views/resources/views/layouts/layout.edge` (admin; AdminKit/Bootstrap 5; used by 21 views)** — `:10` icon; `:12` odometer-plaza CSS; `:13` `style('css/app')` → `/css/app.css`; `:14` `style('css/digisilat-admin')` → `/css/digisilat-admin.css`; `:15-16` `style('lib/vex')`, `style('lib/vex-theme-plain')` → `/lib/vex.css`, `/lib/vex-theme-plain.css`; `:17` `style('lib/select2.min')` → `/lib/select2.min.css`; `:18` `style('lib/jquery.bracket.min')` → `/lib/jquery.bracket.min.css`. Scripts: `:166` `script('js/app.js')` → `/js/app.js`; `:167` jQuery 3.5.1; `:168` `sweetalert.min.js` (1.x; `swal` called at `digisilat-admin.js:468,781`); `:169` bootbox; `:170` `js/datatables.js`; `:171-175` vex, select2, odometer, jquery.bracket, underscore; `:176` hard-coded `/pertandingan/socket.io.min.js` (v4.1.2); `:177` mustache; `:178` `js/digisilat-admin.js`. Ten `data-feather="…"` icons (`:10,32-…`) are rendered by `app.js` (`feather.replace`).

**`resources/views/resources/views/layouts/gelanggang.edge` (admin/gelanggang; same Bootstrap-5 stack, 2 views: `tanding/admin.edge`, `seni/admin.edge`)**

Same URLs as `layout.edge` but hard-coded: `:10` icon, `:12` odometer-plaza, `:13-14` `app.css`/`digisilat-admin.css`, `:15-18` vex/vex-theme/select2/jquery.bracket CSS, `:58` `app.js`, `:59` jQuery 3.5.1, `:60` bootbox, `:61` `datatables.js`, `:62` vex, `:64` select2, `:65` odometer, `:66` jquery.bracket, `:67` underscore, `:68` `socket.io.min.js`, `:69` mustache, `:70` `digisilat-admin.js`. It does **not** load `/lib/sweetalert.min.js`, while `digisilat-admin.js` calls `swal` (468, 781) — any shared handler would throw `swal is not defined` here.

**`resources/views/resources/views/layouts/pertandingan.edge` (live scoring; Bootstrap 3; used by 11 tanding/seni pages)**

| Line | Reference |
|-----:|-----------|
| 9-10 | `/favicon.ico` ← **missing** (only `/pertandingan/favicon.ico` exists) |
| 12 | `/pertandingan/lib/bootstrap.min.css` (v3.4.1) |
| 13-14 | `/pertandingan/assets/css/application.css`, `helper.css` |
| 15 | `/pertandingan/sticky-footer-navbar.css` |
| 16 | `/pertandingan/dist/css/custom.css` ← **missing, no `dist/` dir** |
| 17-18 | `/lib/vex.css`, `/lib/vex-theme-plain.css` |
| 19 | `/pertandingan/lib/confirm/jquery-confirm.min.css` |
| 54 | `/pertandingan/lib/jquery.min.js` (3.5.1) |
| 55 | `/pertandingan/lib/bootstrap.min.js` (3.4.1) |
| 56 | `/js/jquery.dataTables.min.js` |
| 57 | `/js/dataTables.bootstrap4.min.js` (DataTables **Bootstrap 4** integration on Bootstrap **3** markup) |
| 58 | `/lib/select2.min.js` |
| 59 | `/pertandingan/socket.io.min.js` (4.1.2) |
| 60 | `/pertandingan/lib/html2canvas.min.js` (1.0.0-rc.7) |
| 61 | `/pertandingan/lib/underscore-min.js` |
| 62-63 | `/pertandingan/lib/daysjs/dayjs.min.js`, `id.js` |
| 64-67 | `/pertandingan/common/{utils,socketEvent,model,globals}.js` |
| 68 | `/pertandingan/helpers.js` (**0-byte file**) |
| 69 | `/pertandingan/assets/js/jquery.serialize-object.min.js` |
| 70 | `/lib/vex.combined.min.js` |
| 72 | `/pertandingan/lib/confirm/jquery-confirm.min.js` (used by `*-timer.js:49`) |
| 74 | `/js/digisilat-admin.js` (same 26 KB admin glue on every scoring page) |

**Per-page includes (module CSS/JS).** `tanding/display.edge:3` + `tanding/juri.edge:3` (and the six seni display/juri pages at `:3`) load `/pertandingan/starter-template.css`; `tanding/display.edge:6` also loads external `https://unpkg.com/glow-css@0.2.0/dist/css/glow.min.css` (**runtime network dependency**). Module JS: `tanding/display.edge:144-145`, `tanding/dewan.edge:464`, `tanding/juri.edge:328`, `tanding/timer.edge:80-81`; seni equivalents at `ganda/display.edge:134-135`, `ganda/dewan.edge:286`, `ganda/juri.edge:307`, `ganda/timer.edge:30-31`, `regu/display.edge:128-129`, `regu/dewan.edge:344`, `regu/juri.edge:378`, `regu/timer.edge:30-31`, `tunggal/display.edge:126-127`, `tunggal/dewan.edge:316`, `tunggal/juri.edge:439`, `tunggal/timer.edge:30-31`. Each display/timer page loads `/pertandingan/lib/easytimer.min.js` immediately before its module file.

**XHR-loaded static asset**

| Producer | Consumer | URL |
|----------|----------|-----|
| `public/template-bagan.json` | `public/js/digisilat-admin.js:379-389` (`loadJSON`), rendered into `.js-contoh-bagan` (`bagan.edge:25`) | `/template-bagan.json` |

### 1.4 The two visual stacks

| | Admin / gelanggang | Live scoring (`/pertandingan/`) |
|---|---|---|
| CSS framework | Bootstrap **5.0.0-beta3** (compiled into `public/css/app.css`) + **AdminKit PRO v2.3.0** | Bootstrap **3.4.1** (`public/pertandingan/lib/bootstrap.min.css`) |
| JS framework | Bootstrap **5.0.0-alpha2** bundled inside `public/js/app.js` (version mismatch with CSS beta3) | Bootstrap **3.4.1** (`public/pertandingan/lib/bootstrap.min.js`) |
| jQuery | 3.5.1 | 3.5.1 (used) + 1.11.3 (`assets/js/jquery.min.js`, unused) |
| Icons | Feather (inline SVG, from `app.js`), Font Awesome 5.15.3 (`app.css`) | Bootstrap glyphicons (font **404**, see §1.5) |
| Charts | ApexCharts + Chart.js inside `app.js` | none |
| Layout | AdminKit sidebar `.wrapper/.sidebar` | Bootstrap 3 `starter-template.css`, `sticky-footer-navbar.css` |
| Purpose | data entry, undian, jadwal, rekap | dewan/juri/display/timer screens + PDF print target |

### 1.5 Missing / broken references (verified)

| URL referenced | Referencing file:line | Actual state |
|----------------|-----------------------|--------------|
| `/favicon.ico` | `resources/views/resources/views/layouts/pertandingan.edge:9-10` | **404** — file only exists as `public/pertandingan/favicon.ico` |
| `/pertandingan/dist/css/custom.css` | `resources/views/resources/views/layouts/pertandingan.edge:16` | **404** — `public/pertandingan/dist/` does not exist |
| `/pertandingan/fonts/glyphicons-halflings-regular.*` | `public/pertandingan/lib/bootstrap.min.css` (`url(../fonts/…)`) | **404** — fonts are in `public/pertandingan/bootstrap/fonts/`; glyphicons are used (`resources/views/tanding/juri.edge:171,218,225,284`) so arrow icons will be blank |
| `/pertandingan/fonts/ionicons.*`, `/pertandingan/fonts/fontawesome-webfont.*` | orphan CSS `ionicons.min.css`, `font-awesome.min.css` | 404, but the CSS itself is unused |
| `https://unpkg.com/glow-css@0.2.0/...` | `resources/views/tanding/display.edge:6` | external runtime dependency; offline tournament LAN will lose styling |

### 1.6 Orphaned static assets

"Orphan" = not referenced by any `.edge` view or by `digisilat-admin.js` (fonts referenced from CSS count as used; Font Awesome is used).

| Path | Bytes | Why orphan / note |
|------|------:|-------------------|
| `public/fonts/Inter-*` (39 files) | 5,062,100 | `app.css` declares `--bs-font-sans-serif:"Inter",…` but has **no `@font-face`** for Inter → the browser never downloads these files |
| `public/pertandingan/bootstrap/` incl. `css/_pgbackup/` (3 × 146,082) | ~1,240,000 | Bootstrap 3.3.6 sources/maps; runtime uses `pertandingan/lib/bootstrap.min.{css,js}` (3.4.1). Glyphicon fonts here are the only copy |
| `public/pertandingan/{html2canvas.js,html2canvasFix.js,jspdf.min.js,rasterizeHTML.allinone.js}` | 652,629 | only `lib/html2canvas.min.js` is loaded; no `jsPDF` reference in repo |
| `public/pertandingan/{ionicons.min.css,font-awesome.min.css,logo_ipsi.jpg,logo_gowa.jpg}` | 196,881 | not referenced; event logos live inside DOCX headers instead |
| `public/pertandingan/lib/{socket.io.js(v2.4.0),es6-promise*,bootstrap-theme.min.css}` | 99,176 | only `socket.io.min.js` (v4.1.2) is loaded |
| `public/pertandingan/assets/js/{jquery.min.js(1.11.3),holder*,ie-*shims,modul/*-kontrol.js,setup.js}` | ~124,700 | unused IE/legacy/demo modules |
| `public/pertandingan/helpers.js` | 0 | loaded but empty |
| `public/lib/odometer-master/{docs,sass,test,non-min sources,6 unused themes}` | ~511,000 | only `odometer.min.js` + plaza theme are linked |
| `public/lib/promise-polyfill.js`, `public/lib/sweetalert2.all.min.js` | 76,995 | unused (app uses `sweetalert.min.js` v1) |
| `public/js/app.js.LICENSE`, `app.js.LICENSE.txt` | 50,742 | build sidecars, not fetched by browsers |
| `public/uploads/*` (7 files) | 458,979 | not referenced by the DB (see §3) |

### 1.7 `public/pertandingan/` inventory (79 files, 3,535,363 B)

Used ≈ **0.69 MiB**, orphan ≈ **2.68 MiB**. Used files (37):

```
pertandingan/lib/bootstrap.min.css          121,457
pertandingan/lib/bootstrap.min.js            39,680
pertandingan/lib/jquery.min.js               89,476   (v3.5.1)
pertandingan/lib/underscore-min.js           19,358
pertandingan/lib/easytimer.min.js             5,829
pertandingan/lib/html2canvas.min.js         165,202   (v1.0.0-rc.7)
pertandingan/lib/socket.io.min.js            64,273   (v4.1.2)
pertandingan/lib/confirm/jquery-confirm.min.{css,js} 22,546 + 28,231
pertandingan/lib/daysjs/{dayjs.min.js,id.js}  6,427 + 1,043
pertandingan/common/{globals,model,socketEvent,utils}.js 9,032+2,530+345+1,307
pertandingan/assets/css/{application,helper}.css 1,704+33,315
pertandingan/assets/js/jquery.serialize-object.min.js 629
pertandingan/assets/js/modul/* (20 files, 4 variants × admin/display/juri/timer) ~163,000
pertandingan/{starter-template,sticky-footer-navbar}.css 96+678
pertandingan/helpers.js                      0
```

## 2. Prebuilt, source-less bundles

### 2.1 `public/js/app.js` — 1,642,104 B

- Built by webpack; first line: `/*! For license information please see app.js.LICENSE.txt */`.
- `grep`/license sidecars prove it contains: **AdminKit PRO 2.3.0 custom JS**, **Bootstrap 5.0.0-alpha2**, **Feather icons + `feather.replace()`**, **SimpleBar**, **Chart.js**, **ApexCharts** (`ApexCharts` appears 674×), **flatpickr 4.6.6**, **Quill 1.3.7**, **moment.js 2.29.1**, **Popper**, **jsVectorMap**, **Inputmask**, **core-js 3** polyfills, **classnames** (see `public/js/app.js.LICENSE`, `app.js.LICENSE.txt`).
- Module banners visible inside the bundle: `./node_modules/core-js/...` (232 files), `classnames/dedupe.js`, `webpack`; vendored admin code is un-bannered.
- **Source is absent**: no `resources/assets`, no `webpack.mix.js`, no `package.json` build script, no `src/` anywhere. The only build-tooling dependency is `gulp` for BrowserSync (not asset compilation).
- `//# sourceMappingURL=app.js.map` points at a **non-existent** `app.js.map`.
- **Constraint:** reuse as-is. Rebuilding it would require obtaining AdminKit PRO 2.3.0 (commercial, per-project licence) and re-creating its webpack config; the same file is the only place Feather/SimpleBar/sidebar behaviour exists.

### 2.2 `public/css/app.css` — 413,697 B

- Header proves `AdminKit PRO v2.3.0` + `Bootstrap v5.0.0-beta3` + `Font Awesome Free 5.15.3`.
- Font Awesome `@font-face` blocks reference `../fonts/fa-*-400.*` → `/fonts/fa-*` (works).
- Inter is only a CSS variable (`--bs-font-sans-serif`), **no `@font-face`** → 4.83 MiB of Inter files are dead weight.
- No `@page`/print rules of its own (only Bootstrap `d-print-*` utilities), which matters for Puppeteer output (§4.3).

### 2.3 `public/js/datatables.js` — 1,000,120 B

- Another source-less webpack bundle: **DataTables 1.10.23** + Buttons + Responsive + Select + Scroller + **JSZip** + **pdfmake** (client-side export stack).
- The repo never configures DataTables Buttons (`digisilat-admin.js:16-45` only sets `responsive`, `pageLength`, `ordering`), so ~800 KB of bundle (JSZip/pdfmake/Buttons) is dead.
- `public/js/jquery.dataTables.min.js` (86,549) is a second, separate DataTables copy used only by `resources/views/layouts/pertandingan.edge:56-57`.

### 2.4 License sidecars and licensing

| File | Bytes | Content |
|------|------:|---------|
| `public/js/app.js.LICENSE` | 24,900 | webpack module-level licence comments (Feather icon list, classnames MIT, core-js) |
| `public/js/app.js.LICENSE.txt` | 25,842 | aggregated banners: flatpickr v4.6.6 MIT, Bootstrap v5.0.0-alpha2 MIT, Chart.js, Quill 1.3.7, moment, etc. |

Both are unreferenced by HTML and **must be carried over** for MIT attribution. Note: the "4.5 KB LICENSE" figure in the brief is actually `public/js/dataTables.bootstrap4.min.js` (4,520 B); the two `app.js` license files are 24,900 B and 25,842 B. Separately: AdminKit **PRO** is a paid template (`Copyright 2021 Paul Laros / AdminKit`); redistributing the compiled CSS/JS may violate its licence. Root `LICENSE` is Apache-2.0 while `package.json:22` says `"license": "UNLICENSED"` — contradictory.

---

## 3. Uploads

### 3.1 Write path

`app/Services/TournamentService.js:43-66`:

```js
const publicPath = Helpers.publicPath()                 // <root>/public
const image = request.file(name, { types: ['image'], size: '10mb' })
let uuid = short().new().substring(0, 12)               // short-uuid, 12 chars
const fileName = uuid + '-' + image.clientName          // client filename used verbatim
await image.move(publicPath + '/uploads', { name: fileName, overwrite: true })
return '/uploads/' + fileName
```

- Invoked from `TournamentController.update()` (`app/Controllers/Http/TournamentController.js:43-54`) for fields `logo_1` and `logo_2`; skipped when the hidden `url_logo_1`/`url_logo_2` is present (i.e. "keep existing logo").
- DB columns: `tournament.logo_1`, `tournament.logo_2` store the **URL path** (`/uploads/...`), not a file id.
- Naming: `<12-char short-uuid>-<original client filename>`; `overwrite:true` but a fresh uuid makes collisions unlikely. `clientName` is **not slugified** — the declared dependency `slugify@1.5.3` is never required anywhere. Names may contain spaces, Unicode, and (depending on `image.move` sanitisation) path separators.
- `public/uploads` **exists** and is git-tracked. `publicPath()/uploads` is not created on demand; if the directory is absent, `move()` fails (returns `image.moved() === false` and the logo silently becomes `null`).

### 3.2 Limits

| Layer | Setting | Value |
|-------|---------|-------|
| Global multipart | `config/bodyParser.js:110` `files.maxSize` | `20mb` (all files in one request) |
| Auto-processing | `config/bodyParser.js:124` `autoProcess` | `true` (all multipart routes), `processManually: []` |
| Per-file | `TournamentService.js:45-48` | `types: ['image']`, `size: '10mb'` |
| Field names | controller | `logo_1`, `logo_2` |

`types:['image']` validates only the client-declared type/extension, not magic bytes; a crafted file with an `image/*` type (or `.svg` extension) is accepted, stored under the app origin and served as `image/svg+xml` (stored-XSS vector if an admin opens `/uploads/x.svg`). No dimension limit, no re-encode.

### 3.3 Served URL and readers

- Served by the Adonis `Static` server middleware from `public/` → **`/uploads/<fileName>`**, same origin, no auth, `etag:true`, no cache-busting.
- Read by views as `<img src="{{tournament.logo_1}}">`:
  - `resources/views/tanding/display.edge:19,27`; `resources/views/tanding/dewan.edge:9-10,23-24`
  - `resources/views/seni/tunggal/{display.edge:12-13,21-22, dewan.edge:7-8,21-22}`, `seni/ganda/display.edge:12-13,21-22`, `seni/regu/display.edge:12-13,21-22`
  - `resources/views/tournament/edit.edge:50-64` (thumbnails)
- No server-side code reads the directory; no deletion when a logo is replaced (orphan accumulation).

### 3.4 Current contents (DB is authoritative)

10 files, 1,367,472 B. Read-only DB query of `tournament`:

| DB row | `logo_1` | `logo_2` |
|--------|----------|----------|
| `id=5` "Pra Porda 2021" (active) | `/uploads/logo_1_Pra_Porda_2021.png` | `/uploads/logo_2_Pra_Porda_2021.jpeg` |
| `id=6` "POMNAS 2021" | `NULL` | `NULL` |
| `id=10` "Turnamen Pra Proda 2021" | `/uploads/p8TukSJY3cAN-original.jpeg` | `NULL` |

Used = 908,493 B; **7 stale files = 458,979 B**: four other `*-original.jpeg` (26,785 each), `logo_2_Pra_Porda_2021.png` (176,802), `maevaz…-images.jpeg` (9,197), `87tw…times square…jpg` (165,840 — a desktop wallpaper, clearly a test upload).

---

## 4. Exports and printing

### 4.1 Excel — bracket export (`exceljs`)

**Route:** `Route.post('undian/export', 'UndianController.exportExcel')` — `start/routes.js:76` (CSRF-protected, `Shield` global).

**Controller:** `app/Controllers/Http/UndianController.js:147-199`.

```
read  templates/template-bagan-digisilat.xlsx            (1,904,879 B, 98 sheets B_2..B_50 + D_2..D_50)
sheet = workbook.getWorksheet('D_' + jumlahPeserta)      // D_2..D_50 only
for rows > 2: row A = nomor_undian → lookup peserta; write B=nama, C=kontingen
remove every sheet except D_<n> and B_<n>
write exported/Bagan-<turnamen.nama>-<kelas.nama>-<YYYYMMDDHHmmss>.xlsx   (dayjs)
return JSON { filename: 'exported/…xlsx' }
```

Exact output name: `exported/Bagan-${turnamen.nama}-${kelas.nama}-${dayjs().format('YYYYMMDDHHmmss')}.xlsx` (`UndianController.js:191-193`). Paths are **relative to the process CWD**; the app must run from the project root and `exported/` must already exist.

Workbook shape (verified): sheet `D_4` rows: `A1="Nama Skema", B1="SKEMA 4 PESERTA"`; `A2="No Undian", B2="Nama", C2="Kontingen"`; then one row per peserta with `A=<nomor undian>`, `B=<Pesilat n>`, `C=<Kontingen n>`. Sheet `B_4` is the printed bracket with team placeholders. `template-bagan-digisilat-3.xlsx` has the same 98 sheets but is **not referenced** (likely an older variant).

Failure modes: participant count outside 2–50 → "No Sheet Found", controller returns `null` (no file, no JSON); a `nomor_undian` in column A with no matching peserta → `pesilat.nama` throws TypeError; two exports in the same second overwrite each other; tournament/kelas names containing `/` or `..` flow straight into the filesystem path (admin-controlled path traversal).

**Browser flow:** button `.js-undian-export-to-excel` (`resources/views/undian/tanding.edge:42`) → `digisilat-admin.js:780-806` POSTs `undian/export`, receives `{filename}`, then submits the hidden form `.js-download-form` (`undian/tanding.edge:98-99`) by **GET** to `/file/download?filename=<path>`. `FileController.download` (`FileController.js:5-9`) calls `response.attachment(filename)` — Adonis streams the file with `Content-Disposition: attachment; filename=<basename>` and a MIME type derived from the extension (`.xlsx` → `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`). No sandbox: `?filename=../../.env` or `database/digisilat.sqlite` is served. This two-request design must be replaced by a single streamed response.

### 4.2 In-browser bracket rendering (`jquery.bracket`)

- Asset: `public/lib/jquery.bracket.min.js` (25,755 B; unmaintained, last release 2015) + `jquery.bracket.min.css` (5,066 B), included by `resources/views/layouts/layout.edge:18,174` and `resources/views/layouts/gelanggang.edge:18,66`.
- Data source A (real undian page): `settings.setting_value` where `setting_type='TEMPLATE_BAGAN'` (`UndianController.js:63-64,130-131`; rendered into `<input name="template_bagan">` at `undian/tanding.edge:85`); `digisilat-admin.js:353-374` parses `brackets[jumlahPeserta].data` and calls `.bracket({init:…, teamWidth:300})`.
- Data source B (preview page `/undian/bagan`): `/template-bagan.json` fetched by `digisilat-admin.js:379-389`, rendered at `undian/bagan.edge:25` (`bagan.edge:19` also embeds the DB value but the JS uses the XHR).
- JSON schema (both copies): `{ "brackets": { "<n>": { "jumlah": n, "data": { "teams": [[…], …], "results": [] } } } }`.
- **Divergence found:** `public/template-bagan.json` has sizes **2–50**; the live DB row has only **2–19**; values for common sizes are identical. The preview page therefore shows more sizes than the app can actually generate. Seed the rewrite from one canonical source.

### 4.3 PDF — `puppeteer` (10.0.0)

**Route:** `Route.post('pertandingan/export-pdf', 'TandingController.exportToPdf')` — `start/routes.js:122` (CSRF-protected).

**Controller:** `app/Controllers/Http/TandingController.js:153-163`:

```js
const { printed_url } = request.only(['printed_url'])
const browser = await puppeteer.launch({ headless: true })
const page = await browser.newPage()
await page.setViewport({ width: 1645, height: 868 })
await page.goto(printed_url, { waitUntil: 'networkidle2' })
const pdf = await page.pdf({ printBackground: true, landscape: true, scale: 0.6 })
await browser.close()
response.type('application/octet-stream')
response.send(pdf)
```

| Aspect | Observed value |
|--------|----------------|
| Launch | bundled Chromium, `headless: true`, **no** `args` (`--no-sandbox` not set; will fail as root in many containers) |
| Viewport | 1645×868 px |
| URL | `printed_url` = `window.location.href + "?for_printed=1"` set by JS (`public/pertandingan/assets/js/modul/tanding-admin.js:104-108` and the seni variants at `ganda-admin.js:91-95`, `regu-admin.js:120-124`, `tunggal-admin.js:99-103`); hidden form at e.g. `resources/views/tanding/dewan.edge:387-390` |
| Wait | `waitUntil: 'networkidle2'` (default 30 s `goto` timeout; no explicit `timeout`) |
| Page size | **default US Letter**, `landscape: true` → 11×8.5 in; no `format`, no `margin` override, no header/footer template |
| Print | `printBackground: true`, `scale: 0.6`; no `@page` rules in app CSS; print layout relies on `.printed-container(-15)` CSS (`public/pertandingan/assets/css/application.css`) and on the page being rendered with `?for_printed=1` (buttons hidden) |
| Response | `Content-Type: application/octet-stream`, body = raw PDF bytes, **no `Content-Disposition`/filename**, no ETag (dynamic), no `Content-Length` guarantee |
| Failure handling | none — `try/finally` absent, so a `goto`/`pdf` throw leaks the Chromium process; concurrent calls spawn unlimited browsers; `printed_url` is unvalidated (SSRF; can fetch `http://169.254.169.254/…` or internal hosts) |

Because the URL comes from the browser it is normally the app's own absolute URL, so Puppeteer must be able to reach the app (fine when bound `0.0.0.0`, breaks behind some TLS/proxy setups).

### 4.4 Word — `easy-template-x` (`TemplateHandler`)

All four endpoints read a root-relative DOCX template with `fs.readFileSync`, process with `new TemplateHandler().process(buffer, data)`, set `Content-disposition` **directly on the Node response**, set type, and `response.send(buffer)`. They are **GET** endpoints (no CSRF).

| Route (`start/routes.js`) | Controller:lines | Template | Data keys | Output filename |
|---|---|---|---|---|
| `GET pertandingan/cetak-jadwal/pool/:nomor_pool` (`:108`) | `JadwalSeniController.js:142-172` | `templates/template-pool-list.docx` | `{ nomor_pool, pertandinganList }` | `pool-<nomor_pool>.docx` (`:169`) |
| `GET pertandingan/cetak-jadwal/all-pool` (`:110`) | `JadwalSeniController.js:174-217` | `templates/template-pool-list.docx` | `{ pool: [{ idx, nomor_pool, pertandinganList }] }` | `jadwal-seni.docx` (`:214`) |
| `GET pertandingan/cetak-jadwal-tanding/all` (`:111`) | `JadwalTandingController.js:193-234` | `templates/template-gelanggang-list-all.docx` | `{ pertandinganList }` | `jadwal-tanding-<epochms>.docx` (`:230`) |
| `GET pertandingan/cetak-jadwal-gelanggang?kelas=&nomor_gelanggang=` (`:112`) | `JadwalTandingController.js:236-281` | `templates/template-gelanggang-list.docx` | `{ jadwalList: [{ nomor_gelanggang, pertandinganList }] }` | `jadwal-tanding-gelanggang -<n>-<epochms>.docx` (`:277`; note the **space**) |

Headers: `Content-disposition: attachment; filename=<name>` is written **unquoted**; the filename with a space (`jadwal-tanding-gelanggang -1-…docx`) is malformed per RFC 6266 and browsers may truncate it. No `filename*`/UTF-8 variant. `response.type('application/octet-stream')` is applied after the header and before `send` (both write `Content-Type`).

**Placeholders actually present** (extracted from `word/document.xml`):

| Template | Placeholders |
|---|---|
| `template-gelanggang-list-all.docx` (10,272 B, no images) | `{#pertandinganList}…{/pertandinganList}`, `{nomor_partai}`, `{nomor_gelanggang}`, `{kelas}`, `{merah_nama}`, `{merah_kontingen}`, `{biru_nama}`, `{biru_kontingen}`, `{jenis}`, `{ronde}` |
| `template-gelanggang-list.docx` (1,898,939 B, 2 PNGs) | `{#jadwalList}{#pertandinganList}`, `{idx}`, `{nomor_partai}`, `{kelas}`, `{merah_nama}`, `{merah_kontingen}`, `{biru_nama}`, `{biru_kontingen}`, `{nomor_gelanggang}` |
| `template-pool-list.docx` (1,916,484 B, 2 PNGs) | `{#pool}{#pertandinganList}`, `{nomor_penampil}`, `{pesilat}`, `{kontingen}`, `{nomor_pool}`, `{idx}` |
| `template-pool-list copy 2.docx` (**orphan**) | same but typo `{no_penampil}` (would not be substituted) |
| `template-pool-list-all.docx` (**orphan**, 14,276 B) | `{#nomor_pool}`, `{kategori}`, `{pesilat}`, `{kontingen}`, `{nomor_pool}`, `{nomor_penampil}` — code never passes a `nomor_pool` loop context |

**Template risks / baked-in data:** `template-gelanggang-list.docx` and `template-pool-list.docx` embed two large PNGs (`word/media/image2.png` 1,374,606 B 1600×1600; `image1.png` 517,671 B 1200×1468) and a **hard-coded event header** in `word/header1.xml`:
`JADWAL KATEGORI TANDING / PEKAN OLAHRAGA PROVINSI SULAWESI SELATAN XII TAHUN 2021 / MAKASSAR 6 – 10 NOVEMBER 2021`.
`template-pool-list.docx` also contains stray literals `299290228770`, `GELANGGANG {idx}0`, `GELANGGANG {idx}471868555880` (leftover merge artefacts). These will appear verbatim in generated files. The 1.9 MB size of each template is almost entirely these two images.

### 4.5 Every output filename / disposition

| Export | Producer | Filename (as emitted) | Disposition |
|---|---|---|---|
| Bracket XLSX | `exported/Bagan-<tournament>-<kelas>-<YYYYMMDDHHmmss>.xlsx` | returned as JSON `filename`; then downloaded via `/file/download` | `attachment; filename=<basename>` (Adonis `response.attachment`) |
| PDF dewan/juri | in-memory PDF | **none** | none (octet-stream, browser invents a name) |
| Jadwal tanding (all) | buffer | `jadwal-tanding-<epochms>.docx` | `attachment; filename=jadwal-tanding-<epochms>.docx` (unquoted) |
| Jadwal per gelanggang | buffer | `jadwal-tanding-gelanggang -<n>-<epochms>.docx` | `attachment; filename=jadwal-tanding-gelanggang -<n>-<epochms>.docx` (space, unquoted) |
| Jadwal seni per pool | buffer | `pool-<n>.docx` | `attachment; filename=pool-<n>.docx` |
| Jadwal seni all pool | buffer | `jadwal-seni.docx` | `attachment; filename=jadwal-seni.docx` |

### 4.6 Dependencies used by the import/export paths

| Package | Version (lock) | Used at | Notes |
|---|---|---|---|
| `exceljs` | 4.2.1 | `UndianController.js:3,157-193` | writes XLSX templates; Node `fs`/streams |
| `easy-template-x` | 2.0.0 | `JadwalTandingController.js:12`, `JadwalSeniController.js:11` | DOCX template engine (`jszip`, `xmldom`, `lodash.get`) |
| `puppeteer` | 10.0.0 | `TandingController.js:5,155` | downloads Chromium 92 at install |
| `pupeteer` | **0.0.1** | **nowhere** | bogus/typosquat package; no dependencies, no scripts, remove |
| `slugify` | 1.5.3 | **nowhere** | intended for filenames but never required → unused |
| `short-uuid` | 4.2.0 | `TournamentService.js:4,51` | 12-char upload prefix |
| `mime` | 1.4.1 | **nowhere in app** | not required by repo code (Adonis uses `mime-types` internally) |
| `dayjs` | 1.10.4 | `UndianController.js:4,191` | **transitive** (only via `exceljs`) — not declared in `package.json`; fragile |
| `moment` | 2.29.1 | `TandingController.js:4` | **transitive** (only via `@adonisjs/lucid`) — not declared; fragile |
| `underscore` | 1.12.0 | 16 files (controllers/services) | data munging everywhere |
| `underscore.string` | 3.3.5 | 6 files | `s.isBlank`, `s.include`, … |
| `socket.io` | 4.1.2 | `start/socket.js:6` | live-scoring transport; client v4.1.2 served from `/pertandingan/socket.io.min.js` |
| `sqlite3` | 5.0.2 | `config/database.js:33` via Lucid | native module |
| `@adonisjs/*` | framework 5.0.13, lucid 6.2.1, etc. | whole app | Adonis 4 provider stack (EOL) |

**Bun compatibility risks & mitigations** (detail in §7):

| Package | Risk on Bun | Mitigation |
|---|---|---|
| `puppeteer` 10 (Chromium 92, 2021) | **High** — old Chromium + Bun child-process/`fs` edge cases; install hook downloads ~170 MB; root sandbox issues | `puppeteer-core` + system Chrome/Chromium, `PUPPETEER_SKIP_DOWNLOAD=1`, `--no-sandbox` only if needed; or a Node sidecar; or Playwright; or keep "print" client-side (`window.print`) and drop the PDF endpoint |
| `exceljs` 4.2.1 | **Medium** — pure JS but depends on `archiver`, `unzipper`, `readable-stream`, `tmp`, `saxes`; Bun's Node-stream compatibility is good but not perfect | Pin and run a smoke test in CI; fallback: `xlsx` (SheetJS) or direct `jszip` template patching; or generate XLSX in a Node sidecar |
| `easy-template-x` 2 | **Low–Medium** — pure JS (`jszip`, `xmldom`, `lodash.get`) | Smoke-test; fallback `docx-templates`/manual `jszip` substitution (placeholders are already simple `{name}` tokens) |
| `socket.io` 4.1.2 server | **Medium–High** — engine.io over `node:http`; Bun support is partial | Either Bun.serve WebSocket + rewrite the small client glue, or run socket.io in a Node sidecar; keep client file byte-identical if the protocol is unchanged |
| `sqlite3` 5 (native) | **High** — node-gyp/prebuilt binary, ABI-bound | **`bun:sqlite`** (drop-in SQL, no build) |
| `short-uuid` | **Low** — pure JS | `crypto.randomUUID().slice(0,12)` or `nanoid` |
| `mime` 1.4.1 | none (unused) | drop; `Bun.file().type` |
| `slugify` | none (unused) | drop or use for upload names |
| `underscore` / `underscore.string` | Low (pure JS) | `lodash`/native `Array`/`String` |
| `moment` / `dayjs` | Low | `dayjs` (or Temporal/`Intl`) — declare it explicitly |
| `@adonisjs/*`, `bcryptjs` | N/A (replaced) | see §7 |

---

## 5. Operational aspects

### 5.1 Environment variables (`.env`, committed, 9 lines)

| Variable | Value in repo | Config consumer / default | Effect |
|----------|---------------|---------------------------|--------|
| `HOST` | `0.0.0.0` | Adonis `Server` (framework default `127.0.0.1`) | binds all interfaces (needed for LAN scoring) |
| `PORT` | `3333` | Adonis `Server` default `3333` | HTTP port; matches BrowserSync proxy target in `gulpfile.js` |
| `NODE_ENV` | `development` | Adonis framework | dev error pages / stack traces; production must set `production` |
| `CACHE_VIEWS` | `false` | `config/app.js:110` (`Env.get('CACHE_VIEWS', true)`) | compiled Edge cache off in dev; set `true` in prod |
| `DB_CONNECTION` | `sqlite` | `config/database.js:19` | selects the sqlite block |
| `DB_FILENAME` | `digisilat.sqlite` | **nothing** — dead variable | config actually reads `DB_DATABASE` (`config/database.js:35`) and hard-appends `.sqlite` → `database/digisilat.sqlite` |
| `SESSION_DRIVER` | `cookie` | `config/session.js:18` | session driver |
| `APP_KEY` | **empty** | `config/app.js:30` (`Env.getOrFail`), `config/auth.js:75` | required to encrypt session/CSRF cookies; empty ⇒ boot failure (`getOrFail`) or unusable crypto |
| `APP_NAME` | absent | `config/app.js:19` default `'AdonisJs'` | not used in views |
| `HASH_DRIVER`, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_DATABASE` | absent | defaults `bcrypt`, `localhost`, `''`, `root`, `''`, `adonis`; sqlite filename defaults to `digisilat` | unused with sqlite |

No `.env.example` exists. `.env` itself is tracked by git (`git ls-files .env`), i.e. deployment secrets are versioned.

### 5.2 Boot / server

- `server.js:19-23`: `new Ignitor(fold).preLoad('start/socket').appRoot(__dirname).fireHttpServer()` — **`start/socket.js` is preloaded**, so Socket.IO is initialised on boot (`start/socket.js:6`: `use('socket.io')(Server.getInstance())`).
- `start/app.js:13-22` providers: App, View, Lucid, BodyParser, Cors, Shield, Session, Auth.
- `start/kernel.js:15-22` global middleware: BodyParser, Session, Shield, AuthInit, `App/Middleware/ConvertEmptyStringsToNull`, `App/Middleware/TournamentHelper` (loads the active tournament on **every routed request**; static server middleware runs earlier, so asset requests don't hit it).
- `start/kernel.js:56-59` **server** middleware: `Adonis/Middleware/Static`, `Adonis/Middleware/Cors` — static files are served **before** routing and before auth, from `public/` only.
- `ace`: `new Ignitor(...).fireAce()`; the CLI binary `adonis` is **not** a dependency (`@adonisjs/cli` absent), so README's `adonis migration:run` requires a global install — use `node ace migration:run`.
- `database/digisilat.sqlite` exists (147,456 B, git-tracked) with tables incl. `tournament`, `settings`, `pertandingan`, `users`.

### 5.3 Security/config modules (all removable in the rewrite)

| Config | Key settings | Consequence |
|---|---|---|
| `config/shield.js` | CSP directives `{}` (empty; no CSP), `xframe:'DENY'`, `nosniff:true`, `noopen:true`, `csrf.enable:true` for POST/PUT/DELETE; CSRF cookie `httpOnly:false, sameSite:true, maxAge:7200` | blocks framing of scoring pages; forms need `csrfToken` (views embed it in `.wrapper[data-csrf]` and hidden `csrf` inputs); CSRF depends on `APP_KEY` |
| `config/session.js` | driver `cookie`, cookieName `adonis-session`, `clearWithBrowser:true`, `age:'2h'` (unused when clearWithBrowser), cookie `httpOnly:true, sameSite:false, path:'/'`, **no `secure`** | session data lives entirely in an encrypted cookie; no server store; HTTPS deployments should set `secure` |
| `config/hash.js` | driver `bcrypt`, rounds `10` | `bcryptjs` is transitive (via `@adonisjs/auth`), not a declared dependency |
| `config/cors.js` | `origin:false`, methods GET/PUT/PATCH/POST/DELETE, headers true, credentials false, maxAge 90 | effectively disabled CORS; only relevant for cross-origin API use (none) |
| `config/bodyParser.js` | JSON `1mb`/strict, raw `text/*`, form `urlencoded`, files `20mb`, `autoProcess:true`, `processManually:[]` | all multipart routes parse automatically; no `tmp/` directory tracked in repo — BodyParser needs a writable tmp path for every upload |
| `config/app.js` | `allowMethodSpoofing:true`, `trustProxy:false`, http `etag:false`, cookie `httpOnly:true, sameSite:false, maxAge:7200` | no `_method` issues noticed; no proxy awareness (X-Forwarded not trusted) |

### 5.4 Static serving / caching behaviour (must be reproduced or consciously changed)

`config/app.js:113-149`:

| Setting | Value | Behaviour |
|---------|-------|-----------|
| `static.dotfiles` | `'ignore'` | dotfiles (e.g. `/lib/odometer-master/.gitignore`, `.hsdoc`) return 404 |
| `static.etag` | `true` | strong/weak ETag via `send`/`etag` (`etag@1.8.1`, `send@0.16.2`, `serve-static@1.14.1` per `package-lock.json`) |
| `static.extensions` | `false` | no extension fallback: `/css/app` is **404**, `/css/app.css` is required |
| `http.etag` (dynamic) | `false` | JSON/PDF/DOCX responses have no ETag |
| max-age | **not configured** | `send` default `maxAge:0` ⇒ `Cache-Control: public, max-age=0`; every navigation revalidates (304 via `If-None-Match`/`If-Modified-Since`) |
| Content-Type | `mime-types@2.1.29` (via `serve-static`) | `.js` → `application/javascript`, `.json` → `application/json`, `.woff2` → `font/woff2`, `.svg` → `image/svg+xml`; `charset=utf-8` added for text types |
| Range | supported by `send` | not exercised by app assets |
| Compression | **none** in app | all 16.27 MiB served uncompressed unless a reverse proxy gzips |

`ETag` for static files changes only with mtime/size; there is **no content hash in URLs**, so long-lived immutable caching would be wrong.

### 5.5 Dev tooling, build, start, test

`package.json:7-10`:

| Script | Command | Reality |
|---|---|---|
| `start` | `node server.js` | only production start path; requires `APP_KEY` |
| `test` | `node ace test` | **broken boilerplate**: `@adonisjs/vow` is not installed and no `test/` files exist |
| `watch` | `gulp watch` | `gulp@4.0.2` + `browser-sync@2.26.14` only |

`gulpfile.js`: BrowserSync proxy `http://127.0.0.1:3333`, `open:false`, `files` list `/app/**/*.*`, `/config/**/*.*`, `/database/**/*.*`, `/public/**/*.*`, `/resources/views/**/*.*`, `/start/**/*.*`, `/.env`. The globs begin with `/`, which BrowserSync treats as absolute-ish rather than project-relative — likely never matches; should be `app/**/*.*`, etc. BrowserSync's own UI/port defaults to **:3000** (proxying :3333), so the dev URL is not 3333.

There is **no asset build**: no webpack/vite/rollup/laravel-mix config, no `resources/assets`, no `npm run build`. `nodemon` is declared but unused (no script). No lint/format config.

### 5.6 What `npm install` would try to do

1. Fetch ~all Adonis 4 packages (EOL), then:
2. **`sqlite3@5.0.2`** — `node-pre-gyp` downloads a prebuilt N-API binary; on mismatch it runs `node-gyp` (Python 3 + C++ toolchain required). Fails on musl/Alpine or unsupported Node ABIs.
3. **`puppeteer@10.0.0`** — postinstall downloads **Chromium ~170 MB** (revision for Chrome 92) into `node_modules/puppeteer/.local-chromium`; needs network, and `PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=1` to skip. Old Chromium has known CVEs.
4. **`pupeteer@0.0.1`** — a **bogus/typosquat** package (`https://registry.npmjs.org/pupeteer/-/pupeteer-0.0.1.tgz`), no dependencies, no scripts, used nowhere. Remove; it is pure supply-chain surface and confuses tooling.
5. `gulp@4`, `browser-sync@2.26` in devDependencies (old transitive trees; multiple deprecation warnings).
6. No `engines` field anywhere (`package.json`, lock entries) → installs are unpinned w.r.t. Node.

### 5.7 Versions / support status

- `adonis-version: 4.1.0` (`package.json:4`); `@adonisjs/framework` 5.0.13, `@adonisjs/lucid` 6.2.1, `@adonisjs/auth` 3.1.0, `@adonisjs/ace` 5.x — Adonis **4.x is EOL** (last 4.x releases in 2018; Adonis 5/6 are a different architecture).
- No Node version is declared. Known upstream floors: Adonis 4.1 requires **Node ≥ 8**; `puppeteer@10` requires **Node ≥ 10.18.1**; `gulp@4` requires **Node ≥ 10.13**. A Node 10/12/14-era runtime is the realistic target; modern Node (18+/20+) is not validated for Adonis 4.
- Everything here argues for a full rewrite on Bun (as planned) rather than an in-place upgrade.

---

## 6. Bun rewrite: static, uploads, downloads, URL invariants

### 6.1 Serving statics with byte-identical URLs

Old URL space to preserve **exactly** (these appear in Edge templates and cached browser pages):

```
/                                          pages (not files)
/css/app.css  /css/digisilat-admin.css
/fonts/fa-{brands,regular,solid}-400.{eot,svg,ttf,woff,woff2}
/fonts/Inter*                             (currently unreferenced; can drop, see §6.4)
/img/icons/icon-48x48.png
/js/{app.js, datatables.js, digisilat-admin.js, jquery.dataTables.min.js,
     dataTables.bootstrap4.min.js, app.js.LICENSE, app.js.LICENSE.txt}
/lib/{jquery-3.5.1.min.js, bootbox.min.js, sweetalert.min.js, select2.min.{js,css},
      vex.{css,js-combined}, vex-theme-plain.css, underscore-min.js, mustache.min.js,
      jquery.bracket.min.{js,css}, promise-polyfill.js}
/lib/odometer-master/odometer.min.js
/lib/odometer-master/themes/odometer-theme-plaza.css
/pertandingan/**                           (79 files, incl. socket.io.min.js, common/, modul/)
/template-bagan.json
/uploads/<filename>
/favicon.ico                               (FIX: add a real file at public root)
```

Recommended `Bun.serve` shape (one catch-all file handler registered **before** app routes; Bun's `static` map is impractical for 206 files):

```ts
Bun.serve({
  async fetch(req) {
    const url = new URL(req.url)
    if (url.pathname === "/favicon.ico") return serveFile("public/img/icons/icon-48x48.png")
    if (url.pathname.startsWith("/uploads/")) return serveFile("data/uploads", url.pathname.slice(9))
    if (isStaticPath(url.pathname)) return serveFile("public", url.pathname)
    return app.fetch(req) // Bun.serve routes / Hono / own router
  }
})
```

Implementation rules:

1. **Exact map, no extension fallback** — mirror `static.extensions:false`; `/css/app` must 404.
2. **Dotfile ignore** — reject any path segment starting with `.`; `public/lib/odometer-master/.gitignore` must stay 404.
3. **Traversal guard** — `const p = path.resolve(ROOT, decodeURIComponent(url.pathname.slice(1))); if (!p.startsWith(ROOT + path.sep)) return 404`. Reject `%2e%2e`, NUL, backslashes.
4. **Headers** — `Bun.file().type` gives Content-Type; verify the handful that matter:
   - `.js`: Bun emits `text/javascript;charset=utf-8`, legacy `mime-types@2.1.29` emitted `application/javascript`; both are accepted by browsers. If you need byte-identical headers, override to `application/javascript`.
   - `.json` → `application/json`; `.woff2` → `font/woff2`; `.svg` → `image/svg+xml`; `.ico` → `image/x-icon`.
5. **ETag / caching** — Bun does not auto-ETag `Bun.file` responses. Emit `ETag: W/"<mtimeMs>-<size>"` (mimics `send`), honour `If-None-Match` → `304`, and send `Cache-Control: public, max-age=0, must-revalidate` to match legacy behaviour. If you later hash filenames, switch vendor assets to `max-age=31536000, immutable`; **do not** do that while URLs are unchanged.
6. **Compression** — Bun.serve does not gzip. Either pre-compress (`app.js` 1.64 MB → ~400 KB gzip) and serve `.br`/`.gz` when `Accept-Encoding` matches, or put nginx/Caddy in front. This is the single biggest perceived-speed win for the 3.3 MB admin page weight.
7. **Range / HEAD** — return `Content-Length` and handle `HEAD` (Bun does for `Bun.file`); no range support needed for current assets.
8. **Do not rewrite URLs** (no hashes/prefix like `/static/...`): templates and any saved HTML point at these paths; keeping them byte-identical also preserves browser cache semantics.

### 6.2 Uploads directory

- Move storage **out of** `public/` (e.g. `data/uploads/`), mount it at `/uploads/*`; keep the DB values `/uploads/<filename>` unchanged so the many `<img src="{{tournament.logo_1}}">` references keep working. Do not rename existing files.
- Migrate the 3 DB-referenced files (`logo_1_Pra_Porda_2021.png`, `logo_2_Pra_Porda_2021.jpeg`, `p8TukSJY3cAN-original.jpeg`); decide explicitly whether to carry the 7 stale files (they are unreferenced and include a desktop wallpaper).
- Enforce: max 10 MB per logo (legacy), magic-byte/image decode check (not just `Content-Type`), allow-list `png/jpeg/webp`, reject SVG (stored-XSS), sanitize filename to `basename` + ASCII slug while **keeping the uuid prefix pattern** (`<12>-<slug>.<ext>`), and write atomically (temp + rename).
- Add explicit `mkdir -p` at boot (legacy silently failed when the dir was missing).
- Optional: delete replaced logo after the DB commit, or keep tombstones; currently nothing cleans up.
- Serve `/uploads/*` with `Content-Disposition: inline`, `X-Content-Type-Options: nosniff`, and `Cache-Control: public, max-age=31536000, immutable` only if filenames stay uuid-immutable (they are).

### 6.3 Downloads and generated files

- Replace `GET /file/download?filename=` with either (a) `GET /exports/:token` where the token maps to a server-side record, or (b) stream the XLSX in the same POST response (`Content-Disposition: attachment; filename*=UTF-8''…`). Never accept a filesystem path from the client.
- Generate into a private `data/exports/` (or memory), not `exported/` inside the repo; add a retention job.
- For DOCX/PDF: set explicit `Content-Type` + `Content-Disposition` (quoted/`filename*`), `Content-Length`, and no ETag (or a content-hash ETag if you cache).
- PDF: allow-list `printed_url` to the app's own origin (`new URL(u).origin === appOrigin`) and pass the path, not the host, to the renderer; set `page.goto` timeout; `try/finally { browser.close() }`; global concurrency cap (1–2 browsers) or a queue; use `puppeteer-core` + system Chromium (pin a current Chrome), launch with `--no-sandbox` only if the container needs it.
- If a Node sidecar is kept for puppeteer/docx/excel, expose it on a Unix socket/localhost port; the Bun server stays the only public listener.

### 6.4 Asset cleanup opportunities (safe, URL-preserving)

| Delete | Saves | Condition |
|--------|------:|-----------|
| `public/fonts/Inter*` | 4.83 MiB | keep the `"Inter"` family name in CSS; browsers fall back, or add one `@font-face` for `Inter-Regular.woff2` (92,560 B) if the design truly needs it |
| `public/lib/odometer-master/{docs,sass,test}` + unused themes | ~0.46 MiB | only `odometer.min.js` + plaza theme are used |
| unused `public/lib/{promise-polyfill,sweetalert2.all.min}.js` | 77 KiB | not referenced |
| `public/pertandingan` orphans | ~2.68 MiB | remove only after confirming ops tooling doesn't link them directly |
| `templates/{Bagan.xlsx, template-bagan-digisilat-3.xlsx, template-pool-list copy 2.docx, template-pool-list-all.docx, init_data_pertandingan.json}` | 3.65 MiB | unreferenced; keep one XLSX + 3 DOCX |
| source maps/_pgbackup/Bootstrap 3.3.6 sources | ~1.2 MiB | not served |

Caveat: none of these removals is required for the rewrite; they only reduce repo/deploy size. The **must-carry-over** assets are `public/css/app.css`, `public/js/*`, `public/lib/*` (except the unused ones), `public/pertandingan/**` (used subset), `public/fonts/fa-*`, `public/img/icons/icon-48x48.png`, `public/template-bagan.json`, the 3 used DOCX + 1 XLSX template, and the 3 referenced uploads.

---

## 7. Dependency-replacement table

| Legacy package | Role today | Bun-native / maintained replacement | Risk | Notes |
|---|---|---|---|---|
| `@adonisjs/framework` + `@adonisjs/ignitor` + `@adonisjs/fold` + `@adonisjs/ace` | HTTP server, IoC, CLI | `Bun.serve` + Bun router (Hono/Elysia/custom) + `Bun.$` scripts | Low | full rewrite; no Adonis concepts needed |
| `@adonisjs/bodyparser` | multipart/JSON parsing | `req.formData()`, `Bun.file`, `Bun.write` | Low | re-implement 20 MB/10 MB limits and MIME checks |
| `@adonisjs/session` | cookie session (`adonis-session`) | signed/encrypted cookie via `Bun.CryptoHasher`/WebCrypto, or `Bun.SQLite` session table | Low | if auth is dropped, delete sessions entirely |
| `@adonisjs/shield` | CSRF, X-Frame-Options, nosniff | manual headers + CSRF token (double-submit) | Low | keep `X-Frame-Options: DENY` decision; CSRF only needed if auth is added |
| `@adonisjs/cors` | CORS | `Bun.serve` headers / Hono `cors()` | Low | current config `origin:false` = disabled; drop |
| `@adonisjs/auth` (+ `bcryptjs`) | session auth, unused routes | `Bun.password` (argon2id/bcrypt) if auth is built | Low | no login routes today; users table exists |
| `@adonisjs/lucid` + `knex` + `sqlite3` | ORM/query builder + native driver | `bun:sqlite` + hand-written queries or Drizzle/Kysely (`bun:sqlite` dialect) | **High** (migration effort), Low runtime | biggest code change; native build disappears |
| `socket.io` 4.1.2 (server) | live scoring push | Bun.serve `websocket` + tiny pub/sub; or keep socket.io in a Node sidecar | **High** if protocol changes | client `/pertandingan/socket.io.min.js` is v4.1.2; either keep the wire protocol or replace the client too (URL must stay or templates change) |
| `exceljs` 4.2.1 | XLSX template filling | keep `exceljs` (test on Bun) or SheetJS/`jszip` patch | Medium | 98-sheet template; simplest is keep exceljs + golden-file test |
| `easy-template-x` 2.0.0 | DOCX templating | keep (pure JS) or `docx-templates`/`jszip` substitution | Low–Medium | placeholders are simple `{token}`/`{#loop}`; a 150-line jszip substituter is feasible |
| `puppeteer` 10.0.0 | HTML→PDF | `puppeteer-core` + system Chrome; Playwright; or client `window.print()` | **High** | pinned Chromium 92 is EOL/vulnerable; download hook is a CI problem |
| `pupeteer` 0.0.1 | **nothing** | delete | **High** (security) | typosquat; never install |
| `slugify` 1.5.3 | declared, unused | keep if you implement filename slugs | Low | would fix unsanitised export/upload names |
| `short-uuid` 4.2.0 | upload filename prefix | `crypto.randomUUID()` / `nanoid` | Low | keep 12-char shape if you want filename compatibility |
| `mime` 1.4.1 | declared, unused | `Bun.file().type` | Low | delete |
| `dayjs` 1.10.4 | export timestamp | keep (`dayjs` installs cleanly) or `Intl.DateTimeFormat` | Low | **must be declared** (currently transitive via exceljs) |
| `moment` 2.29.1 | formatting in `TandingController` | `dayjs`/`Intl` | Low | **must be declared** otherwise (currently transitive via lucid) |
| `underscore` 1.12.0 | 16 files of `_.map/find/where/sortBy` | native Array methods, or `lodash-es` | Low | mechanical |
| `underscore.string` 3.3.5 | `isBlank/include/...` | native `String` | Low | mechanical |
| `gulp` 4 + `browser-sync` 2.26 | dev proxy/watch | `bun --watch`, `Bun.serve` + `--hot`; optionally a tiny livereload | Low | delete gulpfile; fix the dev proxy story |
| `nodemon` | unused | `bun --watch` | Low | delete |
| `sqlite3` 5.0.2 | native DB driver | **`bun:sqlite`** | High effort / zero build | removes node-gyp, prebuilt binaries, ABI issues |

---

## 8. Unknowns and operational risks

### 8.1 Licensing / provenance

- **AdminKit PRO 2.3.0** (`public/css/app.css` header) is commercial; its licence terms are not in the repo. Redistributing the compiled CSS/JS or reusing it in a new product may require a licence. The source-less `app.js` means you cannot rebuild it from the repo.
- **Font Awesome Free 5.15.3** — MIT/OFL/CC-BY; keep the banner in `app.css` and the `fa-*` files intact.
- **Bootstrap 5.0.0-beta3 / 5.0.0-alpha2 / 3.4.1**, DataTables, jQuery, Quill, Chart.js, ApexCharts, flatpickr, Select2, vex, sweetalert, bootbox: permissive, but attribution files (`public/js/app.js.LICENSE*`) must be retained.
- The **DOCX templates embed event logos and a fixed 2021 header** (IPSI/event marks) — clearing them for another tournament needs the original source images; only the flattened PNGs inside `word/media/` exist.
- Root `LICENSE` = Apache-2.0 vs `package.json` `"license": "UNLICENSED"` — resolve before publishing the rewrite.

### 8.2 Missing source / reproducibility

| Artifact | Source? | Consequence |
|---|---|---|
| `public/js/app.js` (1.64 MB) | no (webpack output; AdminKit PRO) | cannot rebuild/patch; must vendor |
| `public/js/datatables.js` (1.00 MB) | no | cannot remove unused JSZip/pdfmake without a rebuild |
| `public/css/app.css` (414 KB) | no | must vendor |
| `public/js/app.js.map` | referenced but absent | debugging bundle impossible |
| `templates/template-bagan-digisilat-3.xlsx` vs `…digisilat.xlsx` | unknown difference (same 98 sheets, different byte size) | only the base file is used; the other may be a newer/older revision — compare before deleting |
| `templates/Bagan.xlsx` | looks like an old single-size (B_5/D_5) sample | unused; possibly a golden output |
| `exported/*.xlsx` | generated by earlier app versions | only 82 KB; useful as golden-test fixtures for the new Excel writer (filenames encode tournament/kelas/timestamp) |
| `public/pertandingan/helpers.js` | empty (0 B) | page includes it; harmless but suspicious |

### 8.3 Data that must be carried over

1. **DB `settings.setting_type='TEMPLATE_BAGAN'`** (bracket JSON, sizes 2–19 currently) and **`TEMPLATE_TANDING`** (a JSON pertandingan snapshot) — both are live data, not files.
2. **`public/template-bagan.json`** (sizes 2–50) — only for the preview page; reconcile/seed from DB or vice-versa.
3. **`tournament.logo_1/logo_2`** URLs + the 3 referenced files in `public/uploads/`.
4. **`templates/*.docx`/`*.xlsx`** — byte-for-byte, because external printers/referees expect the existing layout.
5. **`database/digisilat.sqlite`** itself (147 KB) — audit 02/03 territory, but the `settings` and `tournament` rows above are required for exports/statics.
6. **`exported/` samples** — optional, only as test fixtures.

### 8.4 Operational risks (legacy and rewrite)

| Risk | Detail | Mitigation in rewrite |
|------|--------|----------------------|
| No auth / open admin | all routes unguarded; RBAC groups commented out (`routes.js:20-22,78,131`) | add auth or network isolation before exposing |
| Arbitrary file read | `FileController.download` → `response.attachment(filename)` | delete; tokenise downloads |
| SSRF + DoS | unvalidated `printed_url` → Chromium; unbounded concurrency | origin allow-list, queue, timeout, `finally close` |
| Unbounded disk growth | `exported/` never cleaned; uploads never deleted; `tmp/` for bodyparser | retention job + tmp cleanup |
| APP_KEY empty / committed `.env` | sessions, CSRF, hashes; `.env` in git | generate secrets at deploy; `.env.example` only |
| `NODE_ENV=development` committed | verbose errors, view cache off | set `production` at deploy; `CACHE_VIEWS=true` |
| No HTTPS-config | `trustProxy:false`, no `secure` cookies, no HSTS | terminate TLS at proxy; set `secure`/`trustProxy` equivalents |
| Missing static files | `/favicon.ico`, `/pertandingan/dist/css/custom.css`, glyphicon fonts | add favicon; create the CSS (or drop the link); copy glyphicon fonts to `/pertandingan/fonts/` |
| External CDN dependency | `https://unpkg.com/glow-css@0.2.0` in `tanding/display.edge:6` | vendor the CSS locally for LAN/offline tournaments |
| No compression/caching | 16.27 MiB public, `max-age=0` | ETag + precompressed assets + optional immutable cache |
| `npm install` fragility | sqlite3 node-gyp, puppeteer Chromium download, bogus `pupeteer`, EOL Adonis tree | rewrite removes all three |
| Dev watch broken | `gulpfile.js` globs start with `/`; BrowserSync on :3000, not :3333 | `bun --watch` and documented ports |
| `npm test` broken | `node ace test` without `@adonisjs/vow`; no tests | add real tests (incl. golden XLSX/DOCX/PDF) |
| Excel edge cases | peserta count >50 or =1 → no sheet; missing peserta → TypeError; same-second collision; names in path | validate count, stream one response, slugify names |
| DOCX header artifact | stray `{idx}0` / long numbers in `template-pool-list.docx` | clean templates and add golden-file tests |
| Node version drift | no `engines`; Adonis 4 EOL | Bun rewrite; no Node requirement |
| Chromium as root | `puppeteer.launch` without `--no-sandbox` | only if container needs it; prefer non-root user |

---

## Appendix A — Verification commands (reproducible, read-only)

```bash
du -sb public templates exported; find public -type f | wc -l   # 17057238 / 9560597 / 82468; 206
for p in /favicon.ico /pertandingan/dist/css/custom.css; do test -e "public$p" || echo "MISS $p"; done
grep -o 'url([^)]*glyphicons[^)]*)' public/pertandingan/lib/bootstrap.min.css | head -1
ls public/pertandingan/fonts 2>/dev/null || echo 'no /pertandingan/fonts (glyphicons 404)'
head -c 200 public/js/app.js; grep -c 'node_modules/' public/js/app.js.LICENSE   # 71
grep -o 'Bootstrap v5[^ ]*' public/js/app.js.LICENSE.txt; grep -o 'Quill Editor v[0-9.]*' public/js/app.js
grep -n 'pupeteer' package.json package-lock.json; git ls-files .env public/uploads exported templates database/digisilat.sqlite | wc -l

python3 - <<'PY'   # DOCX placeholders + embedded media
import zipfile, re, glob
for f in glob.glob('templates/*.docx'):
    z=zipfile.ZipFile(f); xml=z.read('word/document.xml').decode('utf8','ignore')
    print(f, sorted(set(re.findall(r'\{[^{}]{1,60}\}', re.sub(r'<[^>]+>','',xml)))))
    print(' media:', [(n,z.getinfo(n).file_size) for n in z.namelist() if '/media/' in n])
z=zipfile.ZipFile('templates/template-bagan-digisilat.xlsx'); print('xlsx sheets:', re.findall(r'<sheet[^>]*name="([^"]+)"', z.read('xl/workbook.xml').decode()))
PY
python3 - <<'PY'   # DB-referenced uploads / bracket settings
import sqlite3
c=sqlite3.connect('file:database/digisilat.sqlite?mode=ro',uri=True)
print(list(c.execute('select id,nama,logo_1,logo_2 from tournament')))
print([(r[0],len(r[1])) for r in c.execute("select setting_value from settings where setting_type='TEMPLATE_BAGAN'")])
PY
```

Observed results (2026-12-10, branch `rewrite@5ab4049`): `public` 17,057,238 B / 206 files; `templates` 9,560,597 B / 9 files; `exported` 82,468 B / 3 files; `pupeteer@0.0.1` present in `package.json:34` and lock; DB tournaments `logo_1/logo_2` as in §3.4; DB bagan sizes 2–19 vs public JSON 2–50.

## Appendix B — File-reference quick index

- `css/app.css` → `resources/views/layouts/layout.edge:13`, `resources/views/layouts/gelanggang.edge:13`; `css/digisilat-admin.css` → `:14`/`:14`.
- `js/app.js` → `resources/views/layouts/layout.edge:166`, `resources/views/layouts/gelanggang.edge:58`; `js/datatables.js` → `:170`/`:61`; `js/digisilat-admin.js` → `:178`/`:70`/`resources/views/layouts/pertandingan.edge:74`.
- `js/jquery.dataTables.min.js`, `js/dataTables.bootstrap4.min.js` → `resources/views/layouts/pertandingan.edge:56-57`.
- `lib/jquery.bracket.min.{js,css}` → `resources/views/layouts/layout.edge:18,174`, `gelanggang.edge:18,66`; `lib/select2.min.{js,css}` → `layout:17,172`, `gelanggang:17,64`, `pertandingan:58`.
- `lib/vex*` → `layout:15-16,171`, `gelanggang:15-16,62`, `pertandingan:17-18,70`; `lib/sweetalert.min.js` → `layout:168` only.
- `lib/odometer-master/{odometer.min.js, themes/odometer-theme-plaza.css}` → `layout:12,173`, `gelanggang:12,65`; `underscore`, `mustache`, `bootbox` → `layout:175,177,169`, `gelanggang:67,69,60`, `pertandingan:61,73`.
- `pertandingan/socket.io.min.js` → `layout:176`, `gelanggang:68`, `pertandingan:59`; `pertandingan/lib/bootstrap.min.{css,js}` → `pertandingan:12,55`; `pertandingan/lib/{confirm,daysjs,easytimer,html2canvas}` → `pertandingan:19,62-63,60,72` + `*/display.edge`/`*/timer.edge`; `pertandingan/common/*.js`,`helpers.js` → `pertandingan:64-68`.
- `img/icons/icon-48x48.png` → `layout:10`, `gelanggang:10`; `template-bagan.json` → `js/digisilat-admin.js:382` (XHR), rendered at `undian/bagan.edge:25`.
- `uploads/*` → `tournament.logo_1/logo_2` in 6 view files (see §3.3).
