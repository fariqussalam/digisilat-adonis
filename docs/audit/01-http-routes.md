# 01 — HTTP Surface Audit (AdonisJS 4.1 → Bun + SQLite rewrite)

Repo: `/home/agent/digisilat-adonis` (branch `rewrite`).
Scope: complete server-side HTTP surface — routing, middleware, CSRF/session/cookie/CORS/body-parser, every controller action, view/redirect/JSON/file responses, and the contracts a reimplementation must preserve.
Sources read: `start/routes.js`, `start/kernel.js`, `start/app.js`, `start/socket.js` (for socket side-effects), `config/{app,auth,bodyParser,cors,session,shield}.js`, `.env`, `app/Middleware/*`, **all 9 files** in `app/Controllers/Http/`, plus the Edge views and `public/js/digisilat-admin.js` wherever they pin down field names, route names and redirect targets.
Rule followed: read-only elsewhere; this is the only file written. No installs, no servers started.

Legend for confidence: statements are traced to source with `path:line`. Where framework-internal behaviour (Adonis 4.1 / framework 5.0.13, shield 1.0.8, session 1.0.29 per `package-lock.json:88,177,192`) cannot be executed in this environment (`node_modules` is absent), the bullet is marked **[inferred]**.

---

## 1. Runtime & boot

- HTTP server: `server.js:16-22` — `new Ignitor(...).preLoad('start/socket').appRoot(__dirname).fireHttpServer()`. `start/socket.js` is preloaded for **every** process, so Socket.IO is mounted on the same HTTP server as the app.
- Runtime config: `.env:1-8` — `HOST=0.0.0.0`, `PORT=3333`, `NODE_ENV=development`, `CACHE_VIEWS=false`, `DB_CONNECTION=sqlite`, `DB_FILENAME=digisilat.sqlite`, `SESSION_DRIVER=cookie`, `APP_KEY=` (**empty**).
- `config/app.js:30` — `appKey: Env.getOrFail('APP_KEY')`. With an empty `APP_KEY` the app either refuses to boot or boots with an empty signing key; cookies/session encryption depend on it. Treat `APP_KEY` as a required deployment secret in the rewrite.
- View engine: Edge (`config/app.js:100-111`, `cache: Env.get('CACHE_VIEWS', true)`; `.env:4` sets `CACHE_VIEWS=false`). Static assets: `config/app.js:113-150`.
- Providers (`start/app.js:13-22`, order matters): `AppProvider`, `ViewProvider`, `LucidProvider`, `BodyParserProvider`, `CorsProvider`, `ShieldProvider`, `SessionProvider`, `AuthProvider`. Auth provider is registered but **never used** (see §14.1).
- Named middleware declared (`start/kernel.js:41-44`): `auth` and `guest`. Neither is attached to any route (`start/routes.js` contains no `.middleware(` calls; the two groups that would have used `rbac:admin` are commented out at `start/routes.js:20-22,78,81,131`).

---

## 2. Middleware chain that is actually active

`start/kernel.js:15-22` (global, runs only when a route matches):

| # | Middleware | file | Behaviour |
|---|---|---|---|
| 1 | `Adonis/Middleware/BodyParser` | `config/bodyParser.js` | parses JSON / urlencoded / raw / multipart (see §5) |
| 2 | `Adonis/Middleware/Session` | `config/session.js` | attaches `session` to ctx, sets the session cookie (see §4) |
| 3 | `Adonis/Middleware/Shield` | `config/shield.js` | CSP/`X-XSS-Protection`/`X-Frame-Options: DENY`/`X-Content-Type-Options: nosniff`/`X-Download-Options` + CSRF (see §3) |
| 4 | `Adonis/Middleware/AuthInit` | `config/auth.js` | initialises the auth manager; **no auth check is enforced**, it only makes `auth` available |
| 5 | `App/Middleware/ConvertEmptyStringsToNull` | `app/Middleware/ConvertEmptyStringsToNull.js:4-14` | rewrites **`request.body` only**: every `''` value becomes `null`; arrays are preserved (only strict `!== ''` is tested) |
| 6 | `App/Middleware/TournamentHelper` | `app/Middleware/TournamentHelper.js:14-22` | `Tournament.findBy('is_active', 1)` on **every matched request**, then `request.activeTournament = activeTournament` and `view.share({ activeTournament })` |

`start/kernel.js:56-59` (server middleware, runs even when no route matches): `Adonis/Middleware/Static` (serves `public/`) then `Adonis/Middleware/Cors`.

Consequences that must be preserved or consciously changed:

- `request.activeTournament` is the single source of "current tournament" for **all** controller actions. `KategoriController.index` (`app/Controllers/Http/KategoriController.js:15-16`), `PesertaController.tanding/seni/official/create/...`, `UndianController.*`, `Jadwal*`, `Tanding*`, `Seni*` all dereference `request.activeTournament.id`. **If no tournament has `is_active = 1`, those actions throw a TypeError and return the 500 error page.** Only `GET /`, `GET /tournament`, `GET /tournament/create` and static assets still work.
- `view.share({ activeTournament })` makes `activeTournament` available to every Edge template that uses `layouts/layout` — e.g. `resources/views/layouts/layout.edge:71,87,103,128-132` and `resources/views/jadwal/seni.edge:85-97`.
- `TournamentHelper` adds one extra DB SELECT per matched request — a per-request cost the rewrite can cache or fold into a request context.
- `ConvertEmptyStringsToNull` means controllers rarely see `''`; they see `null` (or the key absent). This affects redirects/validation semantics and must be compared field-by-field in the rewrite.

---

## 3. CSRF behaviour (`config/shield.js:134-144`)

- Enabled globally: `enable: true` (`:135`), protected methods `['POST', 'PUT', 'DELETE']` (`:136`), `filterUris: []` (`:137`) → **every** POST route is protected; no exemptions.
- **GET routes are entirely unprotected**, and several GET routes mutate state (`/undian/lock`, `/pertandingan/jadwal/reset-gelanggang`, `/pertandingan/jadwal/reset-pool`, `/pertandingan/jadwal/reset-penampil`, `/kategori-seni/delete/:id`, `/pertandingan/generate-jadwal`, `/pertandingan/generate-jadwal-seni`, `/tournament/seed/:id`, `/tournament/delete-data`). See §14.4.
- Token transport: hidden field `_csrf` (all forms emit it with `csrfField()`) **and** header `x-csrf-token` for XHR. jQuery call sites send it in the body as `_csrf` (`public/js/digisilat-admin.js:53,135,187,212,248,523,579,602,626,796,860`).
- CSRF cookie options (`config/shield.js:138-143`): `httpOnly: false`, `sameSite: true`, `path: '/'`, `maxAge: 7200` (2 h). Cookie name is shield's default token cookie **[inferred: `XSRF-TOKEN`]**; it is deliberately JS-readable, but this app never reads it — the token is server-rendered into pages.
- Token source in views: `csrfToken` global (`resources/views/layouts/layout.edge:22` `data-csrf="{{ csrfToken }}"`, `layouts/gelanggang.edge:22`, `layouts/pertandingan.edge:38`) and `csrfField()` in 16 forms (see §12).
- Failure mode: shield rejects with a 403 (`E_INVALID_CSRF_TOKEN`) and the default error handler renders the HTML error page **[inferred]**; JSON/AJAX callers see that 403 as an error (`$.ajax().fail(...)`, only handled in `public/js/digisilat-admin.js:805-807`).
- `config/shield.js:13-68` CSP has **no directives configured** (`directives: {}`), `reportOnly: false`, `setAllHeaders: false`, `disableAndroid: true` → effectively no CSP; `xss.enabled: true` (`:81-84`), `xframe: 'DENY'` (`:98`), `nosniff: true` (`:112`), `noopen: true` (`:123`).

---

## 4. Session, cookies, flash

- Driver `cookie` (`config/session.js:18`, `.env:7`), cookie name `adonis-session` (`:29`), `clearWithBrowser: true` (`:40`) → session cookie is a browser-session cookie; `age: '2h'` (`:55`) is unused while `clearWithBrowser` is true. Cookie flags: `httpOnly: true`, `sameSite: false`, `path: '/'` (`:66-70`).
- Generic cookie defaults: `httpOnly: true`, `sameSite: false`, `path: '/'`, `maxAge: 7200` (`config/app.js:237-242`).
- **The application never writes to the session.** `grep` for `session.`/`flash` under `app/` finds zero writes; no controller calls `response.withFlash`, `session.flash`, `session.put`, etc. Therefore:
  - `flash.message` and `flash.error` in `resources/views/partials/flash.edge:1,11` are **always empty**; the partial is dead UI included by 9 views (`tournament/index.edge:10`, `kategori/index.edge:17`, `peserta/{tanding,seni,official}.edge:10`, `undian/tanding.edge:9`, `undian/seni.edge:10`, `jadwal/tanding.edge:106`, `jadwal/seni.edge:82`). A reimplementation that keeps the HTML identical may keep the partial but must not rely on flash for UX.
  - The session middleware still runs and (normally) sets the `adonis-session` cookie on matching responses — pure overhead.
- No login/logout/remember routes exist, no `UserController`, no `app/Exceptions/Handler.js`. `config/auth.js:19,30-36` (session authenticator, `uid: 'email'`, `password: 'password'`) is dead configuration.

---

## 5. Body parsing (`config/bodyParser.js`)

- JSON: `limit: '1mb'`, `strict: true`, types `application/json`, `application/json-patch+json`, `application/vnd.api+json`, `application/csp-report` (`:13-51`). **No controller reads JSON bodies**; every POST in the UI is a urlencoded form or jQuery `$.ajax` default (`application/x-www-form-urlencoded; charset=UTF-8`).
- Raw: `text/*` (`:62-66`).
- Form: `application/x-www-form-urlencoded` (`:76-80`) → repeated field names collapse into arrays (`nama[]`, `kelas[]`, `kategori[]`, used by the bulk-peserta forms; see §10.3).
- Files: `multipart/form-data` (`:90-94`), `maxSize: '20mb'` (`:110`), `autoProcess: true` (`:124`), `processManually: []` (`:136`).
- Only one upload path exists: `TournamentController.update` → `TournamentService.uploadImage('logo_1'|'logo_2', request)` (`app/Controllers/Http/TournamentController.js:45-50`, `app/Services/TournamentService.js:43-65`): `request.file(name, { types: ['image'], size: '10mb' })`, stored at `public/uploads/<12-char-short-uuid>-<clientName>` with `overwrite: true`, returns `'/uploads/<fileName>'` or `null`.
- Method spoofing is enabled (`config/app.js:44` `allowMethodSpoofing: true`) so `POST` + `_method=PUT|DELETE` is honoured by the router, but no `PUT`/`DELETE` routes are registered.

---

## 6. CORS (`config/cors.js`)

- `origin: false` (`:19`) → no `Access-Control-Allow-Origin` is emitted; cross-origin browser calls are blocked. `methods` lists GET/PUT/PATCH/POST/DELETE (`:32`), `headers: true` (`:50`), `exposeHeaders: false` (`:65`), `credentials: false` (`:76`), `maxAge: 90` (`:86`).
- Net effect: same-origin only. The live-scoring pages use Socket.IO on the same origin, which is why this never mattered. If the Bun rewrite separates API and CMS origins, CORS becomes a real decision (the audit recommends keeping same-origin or explicit allow-list; do **not** blindly reproduce `origin: false` if clients move).

---

## 7. Static file serving

- `Adonis/Middleware/Static` (`start/kernel.js:57`) serves `public/` at the URL root; `config/app.js:127` `dotfiles: 'ignore'`, `:137` `etag: true`, `:149` `extensions: false`.
- Served directories/files that matter: `/css`, `/js` (including `/js/digisilat-admin.js`), `/lib`, `/img`, `/favicon.ico`, `/template-bagan.json` (loaded with a raw XHR at `public/js/digisilat-admin.js:382`), `/uploads/*` (tournament logos), and the whole `/pertandingan/*` asset tree (Socket.IO client, bootstrap, `common/*.js`, `helpers.js`, `assets/js/modul/*.js`).
- **Not** served statically: `templates/` (docx/xlsx sources) and `exported/` (generated xlsx). Those are read/written from the process CWD. Files are handed to browsers only through `GET /file/download`.
- Static middleware runs before routes, so a real file in `public/` wins over a same-named route; unmatched non-file URLs fall through to the router (404, §8).

---

## 8. Errors, 404, content types

- No custom exception handler (`app/Exceptions` does not exist) and no `resources/views/errors/*` → the framework default handler is used. With `NODE_ENV=development` (`.env:3`) that is the debug page (stack trace, HTML) **[inferred]**; in production it is a generic HTML error page **[inferred]**.
- Unmatched URL → `E_ROUTE_NOT_FOUND` → **404 HTML** (not JSON), after the static middleware fails to find a file.
- `findOrFail` (used at `TournamentController.js:39`, `UndianController.js:204`, `TandingController.js:82,105`, `KategoriController.js:53`, `JadwalSeniController.js:39`) → `E_ROW_NOT_FOUND` → **404 HTML**. AJAX callers (e.g. `/undian/lock?...` is a normal link, but `kategori/*` deletes are AJAX) receive the HTML 404 page; jQuery only calls `.done`, so failures are silent.
- Uncaught TypeErrors (all the no-active-tournament and null-match cases, §14.5/§14.8) → **500 HTML**.
- Content types emitted by the app: `text/html; charset=utf-8` (Edge), `application/json; charset=utf-8` (`response.json`), and explicitly forced `application/octet-stream` for document/PDF responses (`JadwalTandingController.js:232,279`, `JadwalSeniController.js:170,215`, `TandingController.js:161`).
- Redirects: every `response.route(name)` / `response.redirect(path)` is a **302** with `Location` (Adonis default); no 303. AJAX handlers therefore transparently follow the redirect and then call `window.location.reload()`.

---

## 9. Route table (all 73 registrations, in file order)

`start/routes.js` has no route-name customisations (no `.as(...)`), so **every controller route's name is the auto-generated `Controller.action`** (e.g. `TournamentController.save`) and `Route.on('/')` is unnamed. Four paths are registered twice (GET+POST, same action, same URL) and therefore share one name; the second registration wins in the name→URL map (harmless because the path is identical).

| # | Method | Path | Controller.action | routes.js | Inputs | Response | Side effects / notes | CSRF |
|---|---|---|---|---|---|---|---|---|
| 1 | GET | `/` | `Route.on('/').render('index')` | 23 | – | Edge `index` (via `layouts/layout`) | none | n/a |
| 2 | GET | `/file/download` | `FileController.download` | 24 | query `filename` | file download via `response.attachment` | reads arbitrary server path (**risk**) | n/a |
| 3 | GET | `/tournament` | `TournamentController.index` | 29 | – | Edge `tournament.index` | – | n/a |
| 4 | GET | `/tournament/create` | `TournamentController.create` | 30 | – | Edge `tournament.create` | – | n/a |
| 5 | POST | `/tournament/save` | `TournamentController.save` | 31 | `nama`, `tempat`, `waktu` | 302 → `/tournament` | INSERT `tournament` | yes |
| 6 | GET | `/tournament/edit/:id` | `TournamentController.edit` | 32 | param `id` | Edge `tournament.edit` | 404 if id missing | n/a |
| 7 | POST | `/tournament/update` | `TournamentController.update` | 33 | `id`, `nama`, `tempat`, `waktu`, files `logo_1`/`logo_2`, `url_logo_1`/`url_logo_2` | 302 → `/tournament` | UPDATE `tournament`; may move file into `public/uploads` | yes |
| 8 | POST | `/tournament/delete` | `TournamentController.delete` | 34 | `id` | 302 → `/tournament` | DELETE tournament + all child rows (10 tables) | yes |
| 9 | POST | `/tournament/activate` | `TournamentController.activate` | 35 | `id` | 302 → `/tournament` | UPDATE all `tournament.is_active=false`, then target `true` | yes |
| 10 | GET | `/tournament/seed/:id` | `TournamentController.seed` | 36 | param `id` | JSON `{"success":true}` | INSERT kontingen/kelas/kategori_seni/pesilat/pesilat_seni from `app/DTO/seed_data.json`; GET mutates | n/a |
| 11 | GET | `/tournament/delete-data` | `TournamentController.deleteData` | 37 | `id` (query or body) | JSON `{"success":true}` / `{"success":false}` | DELETE child rows only; GET mutates | n/a |
| 12 | GET | `/kategori` | `KategoriController.index` | 42 | – | Edge `kategori.index` | – | n/a |
| 13 | POST | `/kategori/save` | `KategoriController.save` | 43 | `nama`, `type` (`KONTINGEN`/`KELAS`/`SENI`/`JABATAN`) | 302 → `/kategori` | INSERT into the model chosen by `type` | yes |
| 14 | POST | `/kategori/update` | `KategoriController.update` | 44 | `id`, `nama`, `type` | 302 → `/kategori` | UPDATE | yes |
| 15 | POST | `/kategori/delete` | `KategoriController.delete` | 45 | `id`, `type` | 302 → `/kategori` | DELETE | yes |
| 16 | GET | `/kategori-seni/create` | `KategoriController.createSeni` | 46 | – | Edge `kategori.create_seni` | – | n/a |
| 17 | POST | `/kategori-seni/save` | `KategoriController.saveSeni` | 47 | `nama`, `jenis` (`TUNGGAL`/`GANDA`/`REGU`) | 302 → `/kategori` | INSERT `kategori_seni` | yes |
| 18 | GET | `/kategori-seni/edit/:id` | `KategoriController.editSeni` | 48 | param `id` | Edge `kategori.edit_seni` | 404 if missing | n/a |
| 19 | POST | `/kategori-seni/update` | `KategoriController.updateSeni` | 49 | `id`, `nama`, `jenis` | 302 → `/kategori` | UPDATE | yes |
| 20 | GET | `/kategori-seni/delete/:id` | `KategoriController.deleteSeni` | 50 | param `id` | 302 → `/kategori` | DELETE; GET mutates | n/a |
| 21 | GET | `/kategori-seni/manual-update` | `KategoriController.manualUpdateKategori` | 51 | – | JSON `{"success":true,"count":N}` | rewrites `kategori_seni.jenis` from `nama`; utility, no UI | n/a |
| 22 | GET | `/peserta/tanding` | `PesertaController.tanding` | 56 | – | Edge `peserta.tanding` | – | n/a |
| 23 | GET | `/peserta/seni` | `PesertaController.seni` | 57 | – | Edge `peserta.seni` | – | n/a |
| 24 | GET | `/peserta/official` | `PesertaController.official` | 58 | – | Edge `peserta.official` | – | n/a |
| 25 | GET | `/peserta/create/:type` | `PesertaController.create` | 59 | param `type` (`tanding`/`seni`/`official`) | Edge `peserta.create` | – | n/a |
| 26 | GET | `/peserta/edit/:type/:id` | `PesertaController.edit` | 60 | params `type`, `id` | Edge `peserta.edit` | – | n/a |
| 27 | POST | `/peserta/save/:type` | `PesertaController.save` | 61 | **body** `type`, `nama`, one of `kelas` / `kategoriSeni` / `jabatan`, `kontingen` | 302 → list page for that type | INSERT `pesilat`/`pesilat_seni`/`officials` | yes |
| 28 | POST | `/peserta/update/:type` | `PesertaController.update` | 62 | **body** `id`, `type`, `nama`, one of `kelas` / `kategoriSeni` / `jabatan`, `kontingen` | 302 → list page | UPDATE | yes |
| 29 | POST | `/peserta/delete/:type` | `PesertaController.delete` | 63 | **body** `id`, `type` | 302 → list page | DELETE | yes |
| 30 | GET | `/peserta/create-group/:type` | `PesertaController.createGroup` | 64 | param `type` | Edge `peserta.create-group-tanding.edge` | – | n/a |
| 31 | POST | `/peserta/save-group/:type` | `PesertaController.saveGroup` | 65 | param `type`; `kontingen`, `nama[]`, `kelas[]` | 302 → `/peserta/tanding` | INSERT N `pesilat` (fire-and-forget) | yes |
| 32 | GET | `/peserta/create-group-seni` | `PesertaController.createSeniGroup` | 66 | – (no `:type`; `params.type` is `undefined`) | Edge `peserta.create-group-seni.edge` | – | n/a |
| 33 | POST | `/peserta/save-group-seni` | `PesertaController.saveSeniGroup` | 67 | `kontingen`, `nama[]`, `kategori[]` | 302 → `/peserta/seni` | INSERT N `pesilat_seni` (fire-and-forget) | yes |
| 34 | GET | `/undian/tanding` | `UndianController.tanding` | 72 | query `kelas` (kelas id) | Edge `undian.tanding` | – | n/a |
| 35 | GET | `/undian/seni` | `UndianController.seni` | 73 | query `kategori` (kategori_seni id) | Edge `undian.seni` | – | n/a |
| 36 | GET | `/undian/bagan` | `UndianController.bagan` | 74 | – | Edge `undian.bagan` | reads `setting` TEMPLATE_BAGAN; **no UI link** | n/a |
| 37 | POST | `/undian/undi` | `UndianController.undi` | 75 | `kategori`, `type` (`tanding`/`seni`) | 302 → `/undian/tanding` | create/update `undian` + `peserta_undian` (random draw) | yes |
| 38 | POST | `/undian/export` | `UndianController.exportExcel` | 76 | `id` (undian id) | JSON `{"filename":"exported/Bagan-...xlsx"}` | writes xlsx to `exported/`; **may return empty 200** | yes |
| 39 | GET | `/undian/lock` | `UndianController.kunciUndian` | 77 | query `id`, `tipe` (`tanding`/`seni`) | 302 → `/undian/tanding?kelas=<id>` or `/undian/seni?kategori=<id>` | UPDATE `undian.is_locked=true`; GET mutates | n/a |
| 40 | GET | `/pertandingan/generate-jadwal` | `JadwalTandingController.generateJadwal` | 85 | – | 302 → `/pertandingan/jadwal/tanding`, or `/` if already generated, or `/tournament` on error | INSERT `pertandingan` rows, set `tournament.jadwal_generated=true`; GET mutates | n/a |
| 41 | GET | `/pertandingan/jadwal/tanding` | `JadwalTandingController.jadwalTanding` | 86 | query `kelas` (`all` or id) | Edge `jadwal.tanding` | calls `TandingService.getInfoRonde` (read-only, result unused) | n/a |
| 42 | POST | `/pertandingan/jadwal/update-gelanggang` | `JadwalTandingController.updateGelanggang` | 87 | `jumlah_gelanggang` (1-4) | 302 → `/pertandingan/jadwal/tanding` | UPDATE `tournament.jumlah_gelanggang`; empty value = no-op redirect | yes |
| 43 | POST | `/pertandingan/jadwal/update-partai` | `JadwalTandingController.updatePartai` | 88 | `id`, `nomor_gelanggang`, `nomor_partai` | 302 → jadwal tanding | UPDATE `pertandingan` | yes |
| 44 | GET | `/pertandingan/bracket-info` | `JadwalTandingController.bracketInfo` | 89 | query `kelas` | JSON `{kelas,tournament,undian,pesertaUndian,bagan,teams,bracketData}` | reads only | n/a |
| 45 | POST | `/pertandingan/bracket-info` | `JadwalTandingController.bracketInfo` | 90 | body `kelas` | same JSON | reads only | yes |
| 46 | GET | `/pertandingan/rekap-juara` | `JadwalTandingController.rekapJuara` | 91 | query `kelas` (ignored) | Edge `rekap.rekap-juara` | reads only | n/a |
| 47 | POST | `/pertandingan/rekap-juara` | `JadwalTandingController.rekapJuara` | 92 | body `kelas` (ignored) | same Edge | reads only | yes |
| 48 | GET | `/pertandingan/rekap-medali` | `JadwalTandingController.rekapMedali` | 93 | – | Edge `rekap.rekap-medali` | reads only | n/a |
| 49 | POST | `/pertandingan/rekap-medali` | `JadwalTandingController.rekapMedali` | 94 | – | same Edge | reads only | yes |
| 50 | GET | `/pertandingan/jadwal/reset-gelanggang` | `JadwalTandingController.resetGelanggang` | 95 | – | 302 → jadwal tanding | `tournament.jumlah_gelanggang=0`; `pertandingan.nomor_gelanggang=null,status='BELUM_DIMULAI'`; GET mutates | n/a |
| 51 | GET | `/pertandingan/rekap-medali-seni` | `JadwalTandingController.rekapSeni` | 96 | – | **renders missing view `rekap.rekap-medali-seni` → 500** | – | n/a |
| 52 | POST | `/pertandingan/rekap-medali-seni` | `JadwalTandingController.rekapSeni` | 97 | – | same (500) | – | yes |
| 53 | GET | `/pertandingan/get-nilai` | `JadwalTandingController.getNilai` | 98 | `pertandingan_id` (query via `$.get`) | JSON `{"juri_seri":[{nomor_juri,nilai_merah,nilai_biru,hukuman_merah,hukuman_biru}]}` | reads `pertandingan.data_pertandingan` JSON | n/a |
| 54 | GET | `/pertandingan/generate-jadwal-seni` | `JadwalSeniController.generateJadwalSeni` | 102 | – | 302 → `/pertandingan/jadwal/seni` / `/` / `/tournament` | INSERT `pertandingan_seni`, set `tournament.jadwal_seni_generated=true`; GET mutates | n/a |
| 55 | GET | `/pertandingan/jadwal/seni` | `JadwalSeniController.jadwalSeni` | 103 | query `kategori` (`all` or id) | Edge `jadwal.seni` | reads only | n/a |
| 56 | POST | `/pertandingan/jadwal/update-pool` | `JadwalSeniController.updatePool` | 104 | `jumlah_pool` (1-4) | 302 → jadwal seni | UPDATE `tournament.jumlah_pool` | yes |
| 57 | POST | `/pertandingan/jadwal/update-partai-seni` | `JadwalSeniController.updatePartaiSeni` | 105 | `id`, `nomor_pool`, `nomor_penampil` | 302 → jadwal seni | UPDATE `pertandingan_seni` | yes |
| 58 | GET | `/pertandingan/jadwal/reset-pool` | `JadwalSeniController.resetPool` | 106 | – | 302 → jadwal seni | `jumlah_pool=0`; `pertandingan_seni.nomor_pool=null`; GET mutates | n/a |
| 59 | GET | `/pertandingan/jadwal/reset-penampil` | `JadwalSeniController.resetNomorPenampil` | 107 | – | 302 → jadwal seni | `pertandingan_seni.nomor_penampil=null`; GET mutates | n/a |
| 60 | GET | `/pertandingan/cetak-jadwal/pool/:nomor_pool` | `JadwalSeniController.cetakJadwal` | 108 | param `nomor_pool`, query `kategori` | .docx download (`application/octet-stream`) | reads `templates/template-pool-list.docx` | n/a |
| 61 | GET | `/pertandingan/lihat-jadwal/pool/:nomor_pool` | `JadwalSeniController.lihatJadwal` | 109 | param `nomor_pool` | Edge `seni.jadwal` | **no UI link** | n/a |
| 62 | GET | `/pertandingan/cetak-jadwal/all-pool` | `JadwalSeniController.cetakSemuaJadwal` | 110 | query `kategori` | .docx `jadwal-seni.docx` | reads `templates/template-pool-list.docx` | n/a |
| 63 | GET | `/pertandingan/cetak-jadwal-tanding/all` | `JadwalTandingController.cetakSemuaJadwal` | 111 | query `kelas` | .docx `jadwal-tanding-<epoch>.docx` | reads `templates/template-gelanggang-list-all.docx` | n/a |
| 64 | GET | `/pertandingan/cetak-jadwal-gelanggang` | `JadwalTandingController.cetakJadwal` | 112 | query `kelas`, `nomor_gelanggang` | .docx `jadwal-tanding-gelanggang -<n>-<epoch>.docx` | reads `templates/template-gelanggang-list.docx` | n/a |
| 65 | POST | `/pertandingan/jadwal/mulai-pertandingan` | `TandingController.mulaiPertandingan` | 117 | `id`, `nomor_gelanggang`, `status` (empty = start) | 302 → `/pertandingan/jadwal/tanding` | resets other running match in the arena; sets status; lazy-inits `pertandingan.data_pertandingan` | yes |
| 66 | GET | `/tanding/gelanggang/:nomor_gelanggang` | `TandingController.gelanggang` | 118 | param `nomor_gelanggang` | Edge `tanding.admin` | reads only | n/a |
| 67 | GET | `/tanding/gelanggang/:nomor_gelanggang/:halaman` | `TandingController.halaman` | 119 | params; query passed through as `request_params` | Edge `tanding.<halaman>` (`dewan`/`display`/`juri`/`timer`) | reads only; **500 if no `BERJALAN` match** | n/a |
| 68 | POST | `/tanding/pengumuman-pemenang` | `TandingController.pengumumanPemenang` | 120 | `pertandingan_id`, `sudut`, `alasan`, `skor_merah`, `skor_biru` | JSON `{"success":true}` | UPDATE `pertandingan` winner/score; **legacy, no active UI** | yes |
| 69 | POST | `/tanding/pengumuman-pemenang-baru` | `TandingController.pengumumanPemenangBaru` | 121 | `url`, `pertandingan_id`, `sudut`, `alasan_kemenangan`, `poin_merah`, `poin_biru`, `pemenang_juri_<n>` (seri only) | 302 → `url` field | UPDATE winner/score; rewrites `data_pertandingan.hasil_seri` | yes |
| 70 | POST | `/pertandingan/export-pdf` | `TandingController.exportToPdf` | 122 | `printed_url` | PDF bytes, `application/octet-stream`, inline | launches headless Chromium, renders arbitrary URL (**SSRF**) | yes |
| 71 | POST | `/seni/jadwal/mulai-pertandingan` | `SeniController.mulaiPertandingan` | 127 | `id`, `nomor_pool`, `status` (empty = start) | 302 → `/pertandingan/jadwal/seni` | resets all matches in pool; sets status; lazy-inits `data_pertandingan` | yes |
| 72 | GET | `/seni/pool/:nomor_pool` | `SeniController.pool` | 128 | param `nomor_pool` | Edge `seni.admin` | reads only | n/a |
| 73 | GET | `/seni/pool/:nomor_pool/:halaman` | `SeniController.halaman` | 129 | params; query → `request_params` | Edge `seni.<tipe>.<halaman>` where `tipe` is `tunggal` / `ganda` / `regu` | reads only; **500 if no `BERJALAN` match**; **no `current_url` passed** | n/a |

Note on rows 44/45, 46/47, 48/49, 51/52: same URL+same action registered for GET and POST. Only the GET form or the POST form is ever used by the UI; keep both for parity.

---

## 10. Controller-by-controller behaviour

### 10.1 `FileController.js` (13 lines)

`download` (`:5-10`): reads `request.only(['filename'])` (query string, since the UI submits `GET` with `?filename=`); if truthy calls `response.attachment(filename)`. If `filename` is absent the action returns `undefined` → Adonis returns an empty **200** (no file). Behavioural notes:
- `response.attachment(filePath, name, disposition)` resolves the path as given (no `public/` prefix, no sandbox) **[inferred: resolves relative to app root]**, sets `Content-Disposition: attachment` with the basename and a content type from the extension **[inferred: `mime` lookup]**. Callers pass project-relative paths such as `exported/Bagan-....xlsx`, i.e. the contract is "server returns a path relative to the project root, client calls `/file/download` with it".
- **No path sanitisation** → `?filename=.env` / `../../etc/passwd` reads arbitrary files. Must not be reproduced as-is.

### 10.2 `TournamentController.js` (155 lines)

- `index` (`:22-25`): `TournamentService.getTournamentList()` (`Tournament.all().toJSON()`) → `view.render("tournament.index", { tournamentList })`.
- `create` (`:27-29`): `view.render("tournament.create")`, no data.
- `save` (`:31-36`): `request.only(["nama","tempat","waktu"])` → `createTournament` (INSERT, no validation) → `response.route('TournamentController.index')` (302 `/tournament`).
- `edit` (`:38-41`): `Tournament.findOrFail(params.id)` → `view.render("tournament.edit", { tournament })`.
- `update` (`:43-54`): `request.only(["id","nama","tempat","waktu","url_logo_1","url_logo_2"])`; **if `url_logo_1` is falsy** (no existing logo / user pressed "X Ganti"), upload file field `logo_1` and set `params.logo_1`; same for `logo_2`. Then `updateTournament` (UPDATE + assign `logo_1`, `logo_2`) → 302 `/tournament`.
- `delete` (`:56-66`): `request.only(["id"])`; `deleteTournamentData(id)` then `deleteTournament(id)`, both inside a `try/catch` that only `console.log(error)`; always redirects (no feedback). `deleteTournamentData` (`app/Services/TournamentService.js:98-118`) deletes rows from `pertandingan`, `pertandingan_seni`, `undian`, `pesilat_seni`, `pesilat`, `officials`, `kontingen`, `jabatan`, `kelas`, `kategori_seni` for that tournament (`_.each` + async, **not awaited**).
- `activate` (`:68-73`): `activateTournament(id)` → `UPDATE tournament SET is_active=false` for **all** rows, then target `is_active=true` → 302 `/tournament`.
- `seed` (`:75-140`): `Tournament.find(params.id)`; if not found or `seed_data` falsy → 302 `/tournament`. Builds `kontingenList`, `kelasList`, `seniList` (jenis derived from the name containing `tunggal`/`ganda`/`regu`) from `App/DTO/seed_data.json` (loaded at `:13` with `use('App/DTO/seed_data.json')`), `createMany` inside a transaction, then fire-and-forget `_.each` inserts for `peserta` and `peserta_seni`; on catch logs `"Error Seed"` with an **undefined variable `e`** (`:134`, would throw a ReferenceError instead of rolling back cleanly). Always ends with `response.json({success:true})`, even on failure. Returns **JSON, not a redirect**, and it is a GET.
- `deleteData` (`:142-151`): `request.only(['id'])` (GET query works because `only()` reads merged query+body); deletes child data only; JSON `{success:true}` / `{success:false}`.

### 10.3 `PesertaController.js` (288 lines)

Two "type" mechanisms coexist: the route param `:type` and a **body field `type`**. `save`/`update`/`delete` read the **body** (`request.input('type')` at `:70,138`; `request.only(['id','type'])` at `:176`), while `createGroup`/`saveGroup` use the **route param** (`:195,208`). Views do send the hidden body field.

- `tanding` (`:20-26`): `PesilatService.getPesilatTandingList(activeTournament.id)` → `view.render('peserta.tanding', { pesilatList })`.
- `seni` (`:28-34`): `getPesilatSeniList` → `peserta.seni` `{ pesilatList }`.
- `official` (`:36-42`): `getOfficialList` → `peserta.official` `{ officialList }`.
- `create` (`:44-60`): `type = params.type`; four lists via `KategoriService.getKategoriListByType('KONTINGEN'|'KELAS'|'SENI'|'JABATAN', tournament.id)` → `view.render('peserta.create', {kontingenList, kelasList, seniList, jabatanList, type})`.
- `save` (`:62-100`): field map per type: `tanding → ["nama","kelas","kontingen"]`, `seni → ["nama","kategoriSeni","kontingen"]`, `official → ["nama","jabatan","kontingen"]`; `type` from body; inserts `Pesilat` / `PesilatSeni` / `Official` and redirects to `PesertaController.tanding` / `.seni` / `.official`. Unknown/absent `type` falls into the `else` (official) branch. No validation: `pesilat.nama` is `NOT NULL`, so a missing `nama` yields a DB error → 500.
- `edit` (`:102-128`): loads the row by type (`find`, **not** `findOrFail`, so an unknown id yields `null` and the view dereferences it), plus four `toJSON()` lists queried per-model → `view.render('peserta.edit', {pesilat, kontingenList, kelasList, seniList, jabatanList, type})`.
- `update` (`:130-172`): same type map plus `id`; `find` then mutate+save; redirect per type. No 404 on bad id (`Cannot set property of null` → 500).
- `delete` (`:174-191`): body `id`+`type`; `find` + `delete`; redirect per type.
- `createGroup` (`:193-204`): `kelasList`, `kontingenList` (via `KategoriService.getKelasList`/`getKontingenList`) → `view.render('peserta.create-group-tanding.edge', {type, kelasList, kontingenList})`.
- `saveGroup` (`:206-238`): `kontingen` (single), `nama` (array), `kelas` (array, from repeated fields). Builds pairs **only when `kelas[idx] != null`**; for each pair calls `pesilatService.createPesilat(...)` inside `_.each(..., async ...)` — not awaited → inserts may still be running when the 302 is sent. Missing `return` after `response.route('PesertaController.createGroup', {type})` when kontingen is not found, so execution continues into `kontingen.id` → 500. Redirects to `PesertaController.tanding`.
- `createSeniGroup` (`:240-251`): **no `:type` route param**, so `params.type` is `undefined`; view data `{type, kategoriList, kontingenList}` → `peserta.create-group-seni.edge`.
- `saveSeniGroup` (`:253-284`): `kontingen`, `nama[]`, `kategori[]`; same fire-and-forget pattern and same missing-`return` bug (redirect target `PesertaController.createSeniGroup`); redirects to `PesertaController.seni`.

### 10.4 `KategoriController.js` (94 lines)

- `index` (`:14-18`): `getKategoriList(activeTournament.id)` returns `[{type:"KONTINGEN",name:"Kontingen",list:[...]},{type:"KELAS",name:"Kelas",list:[...]}]` (`app/Services/KategoriService.js:57-68`) — note **SENI and JABATAN are not listed** even though the factory supports them; kategori seni is rendered separately from `getKategoriSeniList` (`:70-73`, returns raw `rows`, not JSON). View data: `{ typeList, kategoriSeniList }`.
- `save` (`:20-24`): `{nama, type}` → `createKategori(params, activeTournament.id)`: factory picks `Kontingen|Kelas|KategoriSeni|Jabatan` by `type`, INSERT; 302 `/kategori`.
- `update` (`:26-30`): `{id,nama,type}` → `findOrFail` + `merge({nama})` + save; 302.
- `delete` (`:32-36`): `{id,type}` → `findOrFail` + delete; 302. (Called by AJAX; the 302 is followed and the page reloaded by JS.)
- `createSeni` (`:38-40`): `view.render('kategori.create_seni')`.
- `saveSeni` (`:42-50`): `{nama, jenis}` → new `KategoriSeni` with `tournament_id`; 302 `/kategori`.
- `editSeni` (`:52-55`): `KategoriSeni.findOrFail(params.id)` → `kategori.edit_seni` `{kategori}`.
- `updateSeni` (`:57-64`): `{id,nama,jenis}` → `find` (not OrFail) → mutates → 302. Bad id → 500.
- `deleteSeni` (`:66-70`): `find(params.id)` → `delete`; 302. Bad id → 500. **GET** delete.
- `manualUpdateKategori` (`:72-90`): iterates **all** `kategori_seni` rows (no tournament filter), sets `jenis` from `nama` containing `Tunggal`/`Ganda`/`Regu`, saves each, JSON `{success:true, count}`. GET mutates; no UI.

### 10.5 `UndianController.js` (218 lines)

- `tanding` (`:22-67`): query `kelas`. Always loads `kelasList` (all kelas of active tournament). If no `kelas`: `view.render('undian.tanding', {kelasList})` (note: **only** that key). Else builds `pesilatList` (with `.kelas`, `.kontingen` eagerly attached), `pesilatNamaList`, `undian` (first row for kelas+tournament), `jumlahPeserta`; renders `viewData` `{kelasList, kelas, pesilatList, undian, pesilatNamaList, jumlahPeserta}`. If no `undian`, returns there. Otherwise maps `peserta_undian` → `pesilat.nomor_undian` (number or `'-'`), loads `Setting.findBy('setting_type','TEMPLATE_BAGAN')` and adds `templateBagan = templateBagan.setting_value` (TypeError → 500 if the setting row is missing), renders.
- `seni` (`:69-134`): same shape with query `kategori`, `kategoriSeniList`, `pesilat.kategoriSeni`/`.kontingen`, `pesertaMap[peserta.pesilat_seni_id]`, view `undian.seni`. View-data keys: `{kategoriSeniList}` on first render, then `{kategoriSeniList, kategori, pesilatList, undian, pesilatNamaList, jumlahPeserta, templateBagan}`.
- `undi` (`:136-140`): `{kategori, type}` → `UndianService.undi(params, activeTournament)` → 302 `UndianController.tanding` (**always tanding**, even for seni — the client does `location.reload()` anyway). Service: random shuffle, `Undian.findOrCreate({kelas_id | kategori_seni_id, tournament_id})`, `type='tanding'|'seni'`, `draw_count++`, upserts `peserta_undian.nomor_undian` (`app/Services/UndianService.js:13-60`).
- `bagan` (`:142-145`): `Setting.findBy('setting_type','TEMPLATE_BAGAN')` → `view.render('undian.bagan', {templateBagan: ...setting_value})`.
- `exportExcel` (`:147-199`): body `id` = undian id. Loads `Undian.find(id)` (**no null check**), `Kelas.find(undian.kelas_id)`, `Tournament.find(undian.tournament_id)`, `collectPesertaUndian(id)`. Opens `templates/template-bagan-digisilat.xlsx` (relative to CWD), picks sheet `D_<jumlahPeserta>`; **if sheet is missing `return null` → empty 200**. Fills column B (`nama`) and C (`kontingen`) for rows > 2 by matching column A (`nomor_undian`); deletes every sheet that is not `D_n`/`B_n` **while iterating `eachSheet`**; writes `exported/Bagan-<tournament.nama>-<kelas.nama>-<dayjs YYYYMMDDHHmmss>.xlsx`; responds JSON `{filename: exportedFilename}`. Client then submits the hidden GET form with `filename` (`public/js/digisilat-admin.js:799-804`, form `resources/views/undian/tanding.edge:98-100`).
- `kunciUndian` (`:201-215`): query `get()` = `{id, tipe}`; `Undian.findOrFail(params.id)` → 404 if absent; `is_locked = true`; redirect `'/undian/tanding?kelas=' + undian.kelas_id` when `tipe == 'tanding'`, else `'/undian/seni?kategori=' + undian.kategori_seni_id`. **GET mutates.**

### 10.6 `JadwalTandingController.js` (313 lines)

- `generateJadwal` (`:21-70`): GET. If `activeTournament.jadwal_generated` → 302 `/`. Collects each kelas' `undian` + `peserta_undian` map, calls `PertandinganService.generateJadwal` per undian (which inserts `pertandingan` rows and finally sets `tournament.jadwal_generated = true`); on **any** exception → 302 `/tournament`; success → 302 `/pertandingan/jadwal/tanding`. Writes are not transactional.
- `jadwalTanding` (`:72-105`): `TandingService.getInfoRonde(tournament.id)`; query `kelas`; `kelasList` (all kelas); `pertandinganList` via `getPertandinganList({kelas}, id, true)`; builds `gelanggangMap[1..jumlah_gelanggang]` (`_.where`) and `rondePertandinganList` grouped/sorted by `ronde`. View `jadwal.tanding` with `{kelasList, kelas, rondePertandinganList, gelanggangMap}`.
- `updateGelanggang` (`:107-118`): `{jumlah_gelanggang}`; empty → 302 back (no write); else UPDATE tournament; 302.
- `updatePartai` (`:120-129`): `{id, nomor_gelanggang, nomor_partai}`; `Pertandingan.find` then assign+save; 302 (bad id → 500).
- `resetGelanggang` (`:131-140`): `jumlah_gelanggang=0`; `UPDATE pertandingan SET nomor_gelanggang=null, status='BELUM_DIMULAI' WHERE tournament_id`; 302.
- `bracketInfo` (`:142-146`): `{kelas}` → `getBracketInfo(kelas)` → `response.json`. Service returns `{kelas, tournament, undian, pesertaUndian, bagan, teams, bracketData}` where `bracketData = {teams: [[red,blue],...], results: [[round1...], ...]}` (`app/Services/PertandinganService.js:534-596`). Client only consumes `data.bracketData` (`public/js/digisilat-admin.js:864-869`). Fails (500) if the kelas has no undian.
- `rekapJuara` (`:148-170`): `kelasList = RekapService.getKelasList(id)` (array of kelas ids); loops ids → `Kelas.find(...).toJSON()` + `getRekapJuara(kelas, tournament.id)`; view `rekap.rekap-juara` with `{kelasList, tournament_id, tournament, juaraList}`. `_.sortBy(juaraList, m => { m.kelas.nama })` has a **braces bug** → comparator returns `undefined` → effectively insertion order.
- `rekapMedali` (`:172-181`): `getRekapMedali` → view `rekap.rekap-medali` with `{tournament, rekapMedali}` (`rekapMedali` = `{kelasList, kontingenList, rekapList}`).
- `rekapSeni` (`:183-191`): renders **`'rekap.rekap-medali-seni'`** which does not exist in `resources/views/rekap/` (only `rekap-juara.edge`, `rekap-medali.edge`) → Edge "view not found" → 500. `kategoriList` is built and unused.
- `cetakSemuaJadwal` (`:193-234`): query `kelas`; filters rows with non-null `nomor_partai` **and** `nomor_gelanggang`; DTO keys `{id, ronde, kelas, jenis, nomor_partai, kelas_id, nomor_gelanggang, merah_nama, merah_kontingen, biru_nama, biru_kontingen}` (missing side renders `'-'`); multi-key sort via repeated `_.sortBy` (`ronde`, `nomor_gelanggang`, `nomor_partai`, `kelas_id`); `easy-template-x` renders `templates/template-gelanggang-list-all.docx` with `{pertandinganList}`; headers `Content-disposition: attachment; filename=jadwal-tanding-<Date.now()>.docx` (raw `setHeader`, **unquoted**), `Content-Type: application/octet-stream`, body = docx buffer.
- `cetakJadwal` (`:236-281`): query `kelas` + `nomor_gelanggang`; same DTO plus `idx` (1-based); template `templates/template-gelanggang-list.docx`, context `{jadwalList: [{nomor_gelanggang, pertandinganList}]}`; filename **`'jadwal-tanding-gelanggang -' + nomor_gelanggang + '-' + Date.now() + '.docx'`** (note the space before the dash).
- `getNilai` (`:283-309`): `{pertandingan_id}` from `request.all()` (GET query); raw SQL `Database.select('data_pertandingan').from('pertandingan').where({id})`; `JSON.parse` (**500 on null row**); for each `data_pertandingan.dewanJuri` entry computes totals of `penilaian` per `sudut`; only when `totalNilaiMerah == totalNilaiBiru` pushes `{nomor_juri, nilai_merah, nilai_biru, hukuman_merah (sum of negatives), hukuman_biru}`; responds `{juri_seri: [...]}`.

### 10.7 `JadwalSeniController.js` (245 lines)

- `generateJadwalSeni` (`:18-69`): GET; guard `jadwal_seni_generated` → 302 `/`; loads undian with `type='seni'`; for each peserta_undian inserts `pertandingan_seni` (`status=BELUM_DIMULAI`, `kategori_id`, `peserta_undian_id`, `nomor_penampil=pesertaUndian.nomor_undian`, `pesilat_seni_id`); sets `tournament.jadwal_seni_generated=true`; catch → 302 `/tournament`; success → 302 `/pertandingan/jadwal/seni`.
- `jadwalSeni` (`:71-98`): query `kategori`; `kategoriList` (all); `pertandinganList` via `getPertandinganSeniList({kategori}, id)`; `jumlah_pool = activeTournament.jumlah_pool`; `poolMap[1..jumlah_pool]`. View `jadwal.seni` with `{kategoriList, pertandinganList, kategori, poolMap}` (note: **no `poolMap` guard for `jumlah_pool` 0**, view branches on `activeTournament.jumlah_pool > 0`).
- `updatePool` (`:100-111`): `{jumlah_pool}`, empty → 302 back; UPDATE; 302.
- `updatePartaiSeni` (`:113-121`): `{id, nomor_pool, nomor_penampil}`; `PertandinganSeni.find` + save; 302.
- `resetPool` (`:123-131`): `jumlah_pool=0`; `UPDATE pertandingan_seni SET nomor_pool=null`; 302.
- `resetNomorPenampil` (`:134-140`): `UPDATE pertandingan_seni SET nomor_penampil=null`; 302.
- `cetakJadwal` (`:142-172`): param `nomor_pool`, query `kategori`; DTO `{id, kategori: p.kategori.nama, kontingen: p.kontingen.nama, nomor_penampil, pesilat: p.pesilat.nama, kategori_id}`; sorted by `nomor_penampil` then `kategori_id`; template `templates/template-pool-list.docx`, context `{nomor_pool, pertandinganList}`; `Content-disposition: attachment; filename=pool-<nomor_pool>.docx`; octet-stream.
- `cetakSemuaJadwal` (`:174-217`): query `kategori`; passes `nomor_pool: "not_null"` sentinel (service adds `whereNotNull`); DTO adds `nomor_pool`; sorts then `_.groupBy(orderedList, 'nomor_pool')` → `poolList = [{idx, nomor_pool, pertandinganList}]`; template `templates/template-pool-list.docx` (the `-all` file is unused), context `{pool: poolList}`; filename fixed **`jadwal-seni.docx`**; octet-stream.
- `lihatJadwal` (`:219-242`): param `nomor_pool` (query `kategori` ignored); same DTO/sort; `view.render('seni.jadwal', {nomor_pool, pertandinganList: orderedList})`. No UI link found.

### 10.8 `TandingController.js` (167 lines)

- `mulaiPertandingan` (`:17-46`): `{id, nomor_gelanggang, status}`; `Pertandingan.find(params.id)` (null → 500). If `status` is falsy (client omits it for "Mulai", jQuery sends `''`): set every other `BERJALAN` match in that arena to `BELUM_DIMULAI`, then this one to `BERJALAN`; else set the given `status` (the "Hentikan" button sends `BELUM_DIMULAI`). Then if `data_pertandingan` is `null` or blank, `TandingService.getInitDataPertandingan(pertandingan)` → JSON.stringify → save. 302 → `/pertandingan/jadwal/tanding`.
- `gelanggang` (`:48-63`): `getPertandinganGelanggang(nomor_gelanggang, tournament)`, `pertandinganAktif = _.find(..., el.status.name == 'BERJALAN')`; view `tanding.admin` with `{nomor_gelanggang, halaman: Halaman.list, pertandinganList, pertandinganAktif}`. `Halaman.list` = the four enum objects `{name, label}` with **uppercase** names (`app/Enums/TandingHalaman.js`).
- `halaman` (`:65-78`): `request.get()` → `request_params`; `getPertandinganAktif` (**returns `null` when nothing is running**); view name is the **dynamically built** `` `tanding.${params.halaman}` ``; view data `{nomor_gelanggang, pertandingan, tournament, request_params, current_url: request.url()}`. If `pertandingan` is null the templates dereference `pertandingan.id` → 500. `params.halaman` is attacker-controlled and interpolated into the view path (see §14.9).
- `pengumumanPemenang` (`:80-101`): legacy JSON API. `{pertandingan_id, sudut, alasan, skor_merah, skor_biru}`; `findOrFail`; `params.alasan.toLowerCase()` (**500 if `alasan` missing**); sets `pemenang = sudut.toUpperCase()`, `alasan_kemenangan`, `tanggal_pertandingan = moment().format("YYYY-MM-DD HH:mm:ss")`, `skor_merah/biru = parseInt(...)` (inside try/catch, which cannot actually catch `parseInt` failures → `NaN`); responds `{success:true}`. No UI feeds it any more (the click handler that would is commented out at `public/js/digisilat-admin.js:639-719`).
- `pengumumanPemenangBaru` (`:103-151`): `request.all()` destructured `{url, pertandingan_id, sudut, alasan_kemenangan, poin_merah, poin_biru}`; `findOrFail`; `alasan_kemenangan.toLowerCase()`; `pemenang = sudut.toUpperCase()`; `tanggal_pertandingan` via `moment`; if `alasanKemenangan == 'menang angka'` (already lowercased) → sets `skor_merah/biru = parseInt(poin_*)` and collects fields whose key `includes('pemenang_juri_')` into `data_pertandingan.hasil_seri = [{nomor_juri, pemenang}]` (nomor_juri parsed by `key.split("_")[2]`); JSON parse/stringify inside a try/catch that only `console.log`s. Else (technique/mutlak/etc.) forces `1-0` / `0-1` from `sudut`. Ends with `response.redirect(url)` where **`url` comes from the form's hidden field** (open redirect) and `return`.
- `exportToPdf` (`:153-163`): `{printed_url}` → `puppeteer.launch({headless:true})`, viewport 1645x868, `page.goto(printed_url, {waitUntil:'networkidle2'})`, `page.pdf({printBackground:true, landscape:true, scale:0.6})`, browser closed, `response.type('application/octet-stream')`, `response.send(pdf)`. No `Content-Disposition` (browser displays inline), no URL allow-list (**SSRF**).

### 10.9 `SeniController.js` (77 lines)

- `pool` (`:15-28`): `getPertandinganPool(nomor_pool, tournament)`, `pertandinganAktif = _.find(status.name=='BERJALAN')`; view `seni.admin` with `{nomor_pool, halaman: Halaman.list, pertandinganList, pertandinganAktif}`.
- `halaman` (`:30-43`): `getPertandinganSeniAktif` (may be `null`), `getTipeSeni(pertandingan.kategori_id)` (**throws on null** → 500), `page = ` seni.${tipeSeni}.${params.halaman}``, view data `{nomor_pool, pertandingan, tournament, request_params}` — **`current_url` is missing**, while `resources/views/seni/{tunggal,ganda,regu}/dewan.edge` render `<input type="hidden" name="printed_url" value="{{ current_url }}?for_printed=1">` → empty `printed_url` → PDF export of seni screens fails (§14.8).
- `mulaiPertandingan` (`:45-73`): `{id, nomor_pool, status}`; `PertandinganSeni.find` (null → 500); when `status` falsy sets **all** matches in that pool to `BELUM_DIMULAI`, then this one `BERJALAN`; else set the given status; lazy-init `data_pertandingan` via `SeniService.getInitDataPertandinganSeni`; 302 → `/pertandingan/jadwal/seni`.

---

## 11. Exact route names used by views (all confirmed via `route('...')`)

| Route name | View call sites (`file:line`) |
|---|---|
| `TournamentController.index` | `layouts/layout.edge:31` |
| `TournamentController.create` | `tournament/index.edge:16` |
| `TournamentController.edit` | `tournament/index.edge:49` |
| `TournamentController.save` | `tournament/create.edge:16` |
| `TournamentController.update` | `tournament/edit.edge:23` |
| `TournamentController.delete` | `tournament/index.edge:51` |
| `TournamentController.activate` | `tournament/index.edge:45` |
| `KategoriController.save` | `kategori/index.edge:24` |
| `KategoriController.update` | `kategori/index.edge:44` |
| `KategoriController.delete` | `kategori/index.edge:45` |
| `KategoriController.createSeni` | `kategori/index.edge:60` |
| `KategoriController.editSeni` | `kategori/index.edge:82` |
| `KategoriController.deleteSeni` | `kategori/index.edge:83` |
| `KategoriController.saveSeni` | `kategori/create_seni.edge:16` |
| `KategoriController.updateSeni` | `kategori/edit_seni.edge:16` |
| `PesertaController.tanding` | `layouts/layout.edge:50` |
| `PesertaController.seni` | `layouts/layout.edge:51` |
| `PesertaController.create` | `peserta/tanding.edge:17`, `peserta/seni.edge:17`, `peserta/official.edge:16` |
| `PesertaController.edit` | `peserta/tanding.edge:45`, `peserta/seni.edge:45`, `peserta/official.edge:40` |
| `PesertaController.delete` | `peserta/tanding.edge:46`, `peserta/seni.edge:46`, `peserta/official.edge:41` |
| `PesertaController.save` | `peserta/create.edge:17` |
| `PesertaController.update` | `peserta/edit.edge:17` |
| `PesertaController.createGroup` | `peserta/tanding.edge:20` |
| `PesertaController.saveGroup` | `peserta/create-group-tanding.edge:14` |
| `PesertaController.createSeniGroup` | `peserta/seni.edge:20` |
| `PesertaController.saveSeniGroup` | `peserta/create-group-seni.edge:14` |
| `UndianController.tanding` | `layouts/layout.edge:59` |
| `UndianController.seni` | `layouts/layout.edge:64` |
| `UndianController.undi` | `undian/tanding.edge:50`, `undian/seni.edge:48` |
| `UndianController.exportExcel` | `undian/tanding.edge:42` |
| `UndianController.kunciUndian` | `undian/tanding.edge:45` (+`?tipe=tanding&id=`), `undian/seni.edge:43` (+`?tipe=seni&id=`) |
| `JadwalTandingController.jadwalTanding` | `layouts/layout.edge:73`, `jadwal/tanding.edge:12`, `tanding/admin.edge:9` |
| `JadwalTandingController.generateJadwal` | `layouts/layout.edge:82` |
| `JadwalTandingController.updateGelanggang` | `jadwal/tanding.edge:190` |
| `JadwalTandingController.updatePartai` | `jadwal/tanding.edge:84` |
| `JadwalTandingController.resetGelanggang` | `jadwal/tanding.edge:104` |
| `JadwalTandingController.bracketInfo` | `jadwal/tanding.edge:30` |
| `JadwalTandingController.cetakSemuaJadwal` | `jadwal/tanding.edge:114` (+`?kelas=`) |
| `JadwalTandingController.cetakJadwal` | `jadwal/tanding.edge:132` (+`?kelas=&nomor_gelanggang=`) |
| `JadwalTandingController.rekapJuara` | `layouts/layout.edge:108` |
| `JadwalTandingController.rekapMedali` | `layouts/layout.edge:113` |
| `JadwalSeniController.jadwalSeni` | `layouts/layout.edge:89`, `jadwal/seni.edge:18`, `seni/admin.edge:8` |
| `JadwalSeniController.generateJadwalSeni` | `layouts/layout.edge:98` |
| `JadwalSeniController.updatePool` | `jadwal/seni.edge:153` |
| `JadwalSeniController.updatePartaiSeni` | `jadwal/seni.edge:61` |
| `JadwalSeniController.resetPool` | `jadwal/seni.edge:80` |
| `JadwalSeniController.resetNomorPenampil` | `jadwal/seni.edge:79` |
| `JadwalSeniController.cetakSemuaJadwal` | `jadwal/seni.edge:91` (+`?kategori=`) |
| `TandingController.gelanggang` | `jadwal/tanding.edge:129` |
| `TandingController.halaman` | `tanding/admin.edge:115` |
| `TandingController.mulaiPertandingan` | `jadwal/tanding.edge:172,174`, `tanding/admin.edge:53,55` |
| `TandingController.pengumumanPemenang` | `tanding/admin.edge:102`, `tanding/dewan.edge:383` |
| `TandingController.pengumumanPemenangBaru` | `partials/pengumuman.edge:8`, `tanding/dewan.edge:400` |
| `TandingController.exportToPdf` | `tanding/dewan.edge:387`, `seni/{tunggal,ganda,regu}/dewan.edge:308,278,336` |
| `SeniController.pool` | `jadwal/seni.edge:106` |
| `SeniController.halaman` | `seni/admin.edge:100` |
| `SeniController.mulaiPertandingan` | `jadwal/seni.edge:135,137`, `seni/admin.edge:41,43,82,84` |
| `FileController.download` | `undian/tanding.edge:98` |

Route names **never used in any view** (dead from the UI's perspective, still routed): `TournamentController.seed`, `TournamentController.deleteData`, `KategoriController.manualUpdateKategori`, `UndianController.bagan`, `JadwalSeniController.cetakJadwal`, `JadwalSeniController.lihatJadwal`, `JadwalTandingController.getNilai` (called via a hardcoded URL instead), `JadwalTandingController.rekapSeni`, `PesertaController.official` (page exists but no sidebar link).

---

## 12. Hardcoded URLs, hidden fields and other literal strings

Hardcoded server URLs:
- `/kategori` — sidebar link `resources/views/layouts/layout.edge:40`.
- `/` — brand link `layouts/layout.edge:25`, and `response.route('/')` redirects at `JadwalTandingController.js:25` and `JadwalSeniController.js:22`.
- `/undian/tanding?kelas=<kelas_id>` and `/undian/seni?kategori=<kategori_seni_id>` — `app/Controllers/Http/UndianController.js:211,213`.
- `/pertandingan/get-nilai` — `public/js/digisilat-admin.js:752` (bypasses the route-name helper).
- `/template-bagan.json` — `public/js/digisilat-admin.js:382`.
- `/pertandingan/socket.io.min.js` — `layouts/layout.edge:176`, `layouts/pertandingan.edge:59`, `layouts/gelanggang.edge:68`; `/pertandingan/...` assets throughout `layouts/pertandingan.edge:12-72`.
- Same-origin Socket.IO connections created with query `{type, name:'gelanggang', pertandinganId}` — `public/js/digisilat-admin.js:448,456`; rooms are `` `${query.type}-${query.pertandinganId}` `` (`start/socket.js:12`).

Hidden inputs / literal param names that the server reads or the client sends:
- `data-csrf` on `.wrapper` (`layouts/layout.edge:22`, `layouts/gelanggang.edge:22`); JS fallback `input[name="csrf"]` (`layouts/pertandingan.edge:38`, read at `public/js/digisilat-admin.js:4-8`). The server-facing field name is `_csrf`; `csrf` is **not** read by the server.
- `input[name="jumlah_peserta"]`, `input[name="template_bagan"]` (`undian/tanding.edge:84-85`, `undian/bagan.edge:19`) — **read only by client JS** (`public/js/digisilat-admin.js:352-353`), never POSTed.
- `input[name="jumlah_gelanggang"]` (`jadwal/tanding.edge:109`) and `input[name="jumlah_pool"]` (`jadwal/seni.edge:86`) — hidden inputs rendered **only in the "already configured" branch**, read by client JS (`public/js/digisilat-admin.js:483,539`) to populate the "Atur" dialogs. The setup forms post a `<select>` of the same name (`jadwal/tanding.edge:196`, `jadwal/seni.edge:159`). If the hidden input is absent the dialog's option list is empty.
- `pemenang_juri_<nomor>` radio names generated in `partials/pengumuman.edge:61-64`; parsed server-side by `key.includes('pemenang_juri_')` and `key.split("_")[2]` (`TandingController.js:116-127`).
- `url` hidden field (`partials/pengumuman.edge:12`, `tanding/dewan.edge:404`) — value `{{url}}` (current-URL view global) used as the redirect target (`TandingController.js:149`).
- `printed_url` hidden field = `{{current_url}}?for_printed=1` (`tanding/dewan.edge:389`, `seni/*/dewan.edge:280,310,338`).
- `nomorJuri` hidden input in juri screens (`tanding/juri.edge:7`, `seni/*/juri.edge:7`) — client-side only.

Query parameters accepted by the server: `kelas` (`/undian/tanding`, `/pertandingan/jadwal/tanding`, `/pertandingan/bracket-info`, `/pertandingan/cetak-jadwal-tanding/all`, `/pertandingan/cetak-jadwal-gelanggang`, `/pertandingan/rekap-juara`), `kategori` (`/undian/seni`, `/pertandingan/jadwal/seni`, `/pertandingan/cetak-jadwal/pool/:nomor_pool`, `/pertandingan/cetak-jadwal/all-pool`), `id`+`tipe` (`/undian/lock`), `id` (`/tournament/delete-data`), `pertandingan_id` (`/pertandingan/get-nilai`), `filename` (`/file/download`). `for_printed` and `nomor_juri` are consumed only by templates via `request_params` (`tanding/dewan.edge:380`, `tanding/juri.edge:6-7`, `seni/*/dewan.edge:271,329,301`, `seni/*/juri.edge:6-7`).

---

## 13. Behavioural contracts a reimplementation must preserve

**Routing / redirects**
1. Every mutating form POST responds **302** to a *GET* page; AJAX call sites depend on transparent redirect-following plus `window.location.reload()` (`public/js/digisilat-admin.js:56-58,141-143,188-190,213-215,528-530,584-586,607-612,631-636`). A 200 JSON response in place of the redirect would break these flows.
2. Redirect targets (exact): save/update/delete/activate tournament → `/tournament`; kategori (all six) → `/kategori`; peserta save/update/delete → `/peserta/tanding` | `/peserta/seni` | `/peserta/official`; group save → `/peserta/tanding`; seni-group save → `/peserta/seni`; undian draw → `/undian/tanding`; generate jadwal tanding → `/pertandingan/jadwal/tanding` (or `/` when already generated, `/tournament` on error); generate jadwal seni → `/pertandingan/jadwal/seni`; update/reset pool/gelanggang/partai → the respective jadwal page; mulai pertandingan → the respective jadwal page; `pengumumanPemenangBaru` → the `url` form value; `kunciUndian` → `/undian/tanding?kelas=<id>` | `/undian/seni?kategori=<id>`.
3. Route **names** must remain `Controller.action` (they are the public contract used by 58 distinct route names across 83 `route()` call sites, §11). If the rewrite renames controllers/actions, every view needs updating.
4. Both GET and POST must be accepted for `/pertandingan/bracket-info`, `/pertandingan/rekap-juara`, `/pertandingan/rekap-medali`, `/pertandingan/rekap-medali-seni`.
5. GET-with-side-effects endpoints exist and are used by plain `<a href>` links: `/undian/lock`, `/pertandingan/jadwal/reset-gelanggang`, `/pertandingan/jadwal/reset-pool`, `/pertandingan/jadwal/reset-penampil`, `/kategori-seni/delete/:id`, `/pertandingan/generate-jadwal`, `/pertandingan/generate-jadwal-seni`, `/tournament/seed/:id`, `/tournament/delete-data`. Keeping them GET preserves the UI; making them POST + CSRF is *safer* but requires view changes (documented as an intentional change).

**Form/query field names** (must not be renamed without touching views)
`nama`, `tempat`, `waktu`, `id`, `type`, `url_logo_1`, `url_logo_2`, `logo_1`, `logo_2`, `jenis`, `kelas`, `kategori`, `kategoriSeni`, `jabatan`, `kontingen`, `jumlah_gelanggang`, `nomor_gelanggang`, `nomor_partai`, `jumlah_pool`, `nomor_pool`, `nomor_penampil`, `status`, `pertandingan_id`, `sudut`, `alasan`, `alasan_kemenangan`, `skor_merah`, `skor_biru`, `poin_merah`, `poin_biru`, `pemenang_juri_<n>`, `printed_url`, `url`, `filename`, `_csrf` (and arrays `nama[]`, `kelas[]`, `kategori[]` arriving as repeated names).

**Status codes**
- 200 for all successful page/JSON/document responses (JSON is always `{...}` bodies listed in §10).
- 302 for all redirects (no 303).
- 404 for `findOrFail` misses and unknown routes (HTML page).
- 403 for CSRF failures (HTML page) **[inferred]**.
- 500 for uncaught exceptions (null tournament, null active match, missing setting row, missing view) — HTML page.
- No 201/204/304/400/422 anywhere; there is **no request validation** (`grep` for `Validator`/`request.validate` in `app/`, `start/` returns nothing).

**Content types / headers**
- Views: `text/html; charset=utf-8`.
- JSON: `application/json; charset=utf-8`.
- docx/xlsx/PDF: `application/octet-stream` set explicitly; `Content-Disposition` set via raw `response.response.setHeader('Content-disposition', 'attachment; filename=' + name)` — **unquoted**, so names containing spaces (xlsx export path and `jadwal-tanding-gelanggang -<n>-...docx`) are technically malformed. Reproduce byte-for-byte only if a downstream consumer depends on it; otherwise emit a quoted filename (flagged as a deliberate improvement).
- PDF: `application/octet-stream`, no `Content-Disposition` → inline display.
- `/file/download`: framework `attachment` behaviour; `Content-Disposition: attachment` with basename **[inferred]**.
- Shield security headers on every matched response: `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `X-Download-Options: noopen`, `X-XSS-Protection` enabled; **no CSP**.

**Generated filenames** (exact patterns)
- xlsx: `exported/Bagan-<tournament.nama>-<kelas.nama>-<YYYYMMDDHHmmss>.xlsx` (component separator `-`, no sanitising; e.g. `exported/Bagan-Pra Porda 2021-A Putra-20210525210910.xlsx` already exists in `exported/`).
- tanding all: `jadwal-tanding-<Date.now()>.docx`.
- tanding per arena: `jadwal-tanding-gelanggang -<nomor_gelanggang>-<Date.now()>.docx` (leading space before `-`).
- seni per pool: `pool-<nomor_pool>.docx`.
- seni all pools: `jadwal-seni.docx`.
- uploads: `public/uploads/<12-char-short-uuid>-<original client filename>` → stored URL `/uploads/<fileName>`.
- Template files consumed: `templates/template-bagan-digisilat.xlsx` (sheets `D_<n>` data, `B_<n>` bracket), `templates/template-gelanggang-list-all.docx` (context `{pertandinganList}`), `templates/template-gelanggang-list.docx` (context `{jadwalList:[{nomor_gelanggang, pertandinganList}]}`), `templates/template-pool-list.docx` (context `{nomor_pool, pertandinganList}` **or** `{pool:[{idx,nomor_pool,pertandinganList}]}`).

**JSON response shapes** (exact keys)
- `{"success":true}` — `TournamentController.seed`, `TandingController.pengumumanPemenang`, `KategoriController.manualUpdateKategori` (with `"count":N`).
- `{"success":false}` — `TournamentController.deleteData` catch.
- `{"filename":"<exported path>"}` — `UndianController.exportExcel`.
- `{"juri_seri":[{nomor_juri,nilai_merah,nilai_biru,hukuman_merah,hukuman_biru}]}` — `JadwalTandingController.getNilai` (empty array when no ties).
- bracket info object `{kelas, tournament, undian, pesertaUndian, bagan, teams, bracketData:{teams, results}}` — `bracketInfo`; only `bracketData` is consumed by the client.

**Socket.IO coupling** (`start/socket.js`, preloaded at boot) — HTTP actions do not emit; the browser emits after being redirected: `socket.emit('refresh-pertandingan', aktifId)` (`public/js/digisilat-admin.js:609,633`) → server re-broadcasts `refresh` to every room whose name contains the id (`start/socket.js:137-156`). Room naming: `` `${query.type}-${query.pertandinganId}` `` (`:12`). Event names to preserve: client→server `get-data-pertandingan`, `input-skor`, `hapus-skor`, `kontrol-ronde`, `timer-command`, `get-data-pertandingan-seni`, `input-skor-pengurangan`, `input-skor-kemantapan`, `input-skor-hukuman`, `hapus-skor-hukuman`, `set-diskualifikasi`, `seni-pengumuman-skor`, `input-skor-ganda`, `input-skor-hukuman-ganda`, `hapus-skor-hukuman-ganda`, `refresh-pertandingan`; server→client `data-pertandingan`, `data-pertandingan-seni`, `kontrol-ronde`, `timer-command`, `refresh`. The rewrite's HTTP `mulaiPertandingan` must continue to be followed by this client-side emit, or be changed together with the live pages.

---

## 14. Unknowns, risks and inconsistencies

1. **No authentication or authorisation at all.** `start/routes.js:20-22,78,81,131` show the intended RBAC (`rbac:admin`, `rbac:admin,gelanggang`) but the groups are commented out, there is no `rbac` middleware file (`app/Middleware/` has only 2 files), no `UserController`, no login route (`Route.get('/login', ...)` commented at `:20`), and `auth`/`guest` named middleware (`start/kernel.js:41-44`) are never attached. Every endpoint — including `/tournament/delete`, `/file/download`, `/pertandingan/export-pdf` — is world-accessible. This is the single largest behavioural difference to decide on in the rewrite.
2. **Arbitrary file read** via `GET /file/download?filename=` (`FileController.js:5-9`); no allow-list, no `path.resolve` check, no auth. `?filename=.env` is the obvious exploit.
3. **SSRF** via `POST /pertandingan/export-pdf` → `puppeteer.page.goto(request.input('printed_url'))` (`TandingController.js:153-163`) and **open redirect** via `pengumumanPemenangBaru`'s `response.redirect(url)` (`TandingController.js:149`) where `url` is a form field.
4. **CSRF is method-based only**: 9 state-changing endpoints are GET (list in §13.5) and therefore unprotected; also `guest`-free/no-auth means CSRF is the only barrier for POSTs.
5. **No active tournament ⇒ 500** on almost every page (`TournamentHelper.js:15-19` shares `null`; controllers dereference `.id` e.g. `KategoriController.js:15`, `PesertaController.js:22`, `UndianController.js:26`). Fresh install cannot reach `/kategori`, `/peserta/*`, `/undian/*` until a tournament is created *and* activated. The layout also dereferences `activeTournament.jadwal_generated` (`layout.edge:71,87,103`).
6. **Missing view** `rekap.rekap-medali-seni` (`JadwalTandingController.js:187`) — the route pair 51/52 always 500s.
7. **`current_url` not passed by `SeniController.halaman`** (`SeniController.js:37-42`) while all three seni dewan views use it for `printed_url` (`seni/*/dewan.edge`), so "Export to PDF" on seni screens submits an empty `printed_url` (puppeteer `goto('')` → error, `TandingController.js:158`).
8. **`getTipeSeni` comma bug**: `else if (s.include(nama), 'ganda')` / `'regu'` (`app/Services/PertandinganService.js:390,392`) — comma operator makes both branches always truthy, so the name-based detection collapses to `ganda`; the explicit `if (kategori.jenis == 'TUNGGAL') ...` overrides below. Any seni category whose `jenis` is not one of the three strings resolves to the `ganda` template set. Also `findOrFail` there → 500 for orphaned `kategori_id`.
9. **View-name injection / 500s on live screen URLs**: `tanding.${params.halaman}` (`TandingController.js:69`) and `seni.${tipeSeni}.${params.halaman}` (`SeniController.js:35`) interpolate unvalidated path params. Only lowercase `dewan|display|juri|timer` resolve (`app/Enums/TandingHalaman.js`, `SeniHalaman.js` hold the **uppercase** names and the templates lowercase them: `tanding/admin.edge:113`, `seni/admin.edge:99`). Opening `/tanding/gelanggang/1/dewan` while no match is `BERJALAN` passes `pertandingan = null` and the templates throw → 500; same for `/seni/pool/1/dewan` plus the `getTipeSeni(null.kategori_id)` TypeError.
10. **Two sources of truth for `type`** in peserta routes: path `:type` vs body `type` (`PesertaController.js:70,138,176`). `POST /peserta/save/seni` with body `type=tanding` writes a `pesilat`, not a `pesilat_seni`. `GET /peserta/create-group-seni` has no `:type` param yet the controller reads `params.type` (`PesertaController.js:242`) → `undefined`.
11. **Fire-and-forget writes**: `_.each(data, async ...)` without awaiting in `PesertaController.saveGroup` (`:228`), `saveSeniGroup` (`:274`), `TournamentController.seed` (`:107,120`), `TournamentService.deleteTournamentData` (`app/Services/TournamentService.js:113`). Redirects can precede write completion; errors are unhandled rejections or lost. `saveGroup`/`saveSeniGroup` also lack `return` after the "kontingen not found" redirect (`:213`, `:259`) → guaranteed 500 on that path.
12. **`TournamentController.seed` catch references undefined `e`** (`:134`), so a failure inside the transaction throws a `ReferenceError` and `trx.rollback()` is never reached; the endpoint still returns `{"success":true}` on the success path and the JSON returns regardless.
13. **Logo update logic** (`TournamentController.js:44-52`): when `url_logo_1`/`url_logo_2` are posted (logo kept), `params.logo_1/logo_2` stay undefined and `updateTournament` assigns `undefined` to the columns; whether the logo survives depends on Lucid/knex skipping `undefined` **[inferred: skipped in the update payload]**. Verify on a running instance before deciding the rewrite's semantics.
14. **`moment` is required but not declared**: `const moment = require('moment')` (`TandingController.js:4`) while `package.json` dependencies list no `moment` (it was presumably hoisted transitively in 2021). Two controller actions (`pengumumanPemenang`, `pengumumanPemenangBaru`) hard-depend on it → `Module not found` risk on a clean install. Date contract: `YYYY-MM-DD HH:mm:ss` written to `pertandingan.tanggal_pertandingan`.
15. **`exportExcel` failure modes**: missing sheet returns `null` (200 empty body) instead of JSON `{filename}` (`UndianController.js:163-167`); `workbook.removeWorksheet` mutates while `eachSheet` iterates (`:180-188`); `Undian.find(id)`/`Kelas.find`/`Tournament.find` have no null checks (500); output filename may contain spaces/slashes from tournament/kelas names; the endpoint is a POST that writes to disk with no auth.
16. **`getNilai` is fragile**: raw-SQL row may be null (`JadwalTandingController.js:286-287`), `JSON.parse` of a possibly-null column, and the response only includes tied judges.
17. **Dead / unreachable routes and views**: `GET /undian/bagan` (view exists, no link), `GET /pertandingan/lihat-jadwal/pool/:nomor_pool` (no link), `GET /kategori-seni/manual-update` (utility), `GET /tournament/seed/:id` (no link), `GET /tournament/delete-data` (no link), `POST /tanding/pengumuman-pemenang` (JSON legacy; its client handler is commented out), `GET /peserta/official` (page renders but no sidebar entry). `templates/template-pool-list-all.docx`, `templates/Bagan.xlsx`, `templates/template-bagan-digisilat-3.xlsx`, `templates/template-pool-list copy 2.docx` are never referenced.
18. **Flash is never written** (§4) → `flash.message`/`flash.error` UI is dead; user feedback after mutations is only "page reloaded". A rewrite that preserves HTML but starts using flash would *change* observable behaviour (alerts appear).
19. **`url` view global is undocumented in this codebase** — `layouts/layout.edge:30-112` call `url.includes(...)` (so it must be a string at runtime) and `partials/pengumuman.edge:12` / `tanding/dewan.edge:404` interpolate `{{url}}` as the POST redirect target. Whether it is the path, path+query, or absolute URL should be confirmed on a running instance; the rewrite should expose an equivalent `url` (current request path) global to keep templates byte-identical.
20. **`response.route(name)` name collisions** for GET+POST pairs (§9 note). In Adonis the last registration wins in the name map; the rewrite should resolve names deterministically (same URL either way).
21. **`setting` row required**: `UndianController.tanding` (`:63-64`), `UndianController.seni` (`:130-131`), `UndianController.bagan` (`:143-144`) and `PertandinganService.getTemplateBagan` call `Setting.findBy('setting_type','TEMPLATE_BAGAN')` and then read `.setting_value` — a missing row is a 500.
22. **`jumlah_gelanggang` / `jumlah_pool` are unvalidated** (any string, no range check) and drive `for` loops in both controllers and views (`JadwalTandingController.js:82`, `JadwalSeniController.js:86`, `jadwal/tanding.edge`, `jadwal/seni.edge:97-99`) → negative/huge values silently produce empty or expensive pages. UI limits to 1-4 but the server does not.
23. **Error pages**: no custom error views/handler (§8), `NODE_ENV=development` in `.env:3` means stack traces to the browser in the shipped config.
24. **Empty `APP_KEY`** (`.env:8`) — session/CSRF/cookie signing depends on it; must be provisioned in the Bun rewrite (e.g. `Bun.env` secret).
25. **`UndianController.tanding` first-render data key inconsistency** (`{kelasList}` at `:29` vs full `viewData` later at `:47,66`) — templates tolerate it, but note the key set differs by branch.
26. **`UndianController.undi` always redirects to `/undian/tanding`** even for `type=seni` (`:139`); the client reloads in place so it is invisible. Preserve only if the reference behaviour must match exactly.
27. **`rekapJuara` sort comparator** missing `return` (`JadwalTandingController.js:168`) → rows are not globally sorted; `Kelas.find` is called per kelas id (N+1), and `getRekapJuara` is per kelas (N+1) — performance note for the rewrite.
28. **Per-request DB work in middleware** (`TournamentHelper`) plus N+1 queries in list actions (`getPesilatTandingList`, `getPertandinganList`, `UndianController.tanding/seni`) — a rewrite can use SQL joins but must return the same nested object shapes (`pesilat.kelas.nama`, `pesilat.kontingen.nama`, `pertandingan.status.name/.value`, `pertandingan.kelas.nama`, `pertandingan.kategori.nama`, `pertandingan.pesilat.nama`, `pertandingan.kontingen.nama`) because the Edge templates read exactly those paths.
29. **`status` shapes differ by layer**: DB stores raw strings (`BELUM_DIMULAI`, `BERJALAN`, `SELESAI`); `PertandinganService.getPertandinganStatus` converts them to `{name, value}` for tanding/seni jadwal+live views (`app/Services/PertandinganService.js:204-219`); `mulaiPertandingan` writes raw strings. A rewrite must keep both (DB strings + view objects).
30. **`request.only()` reads merged query+body** in Adonis 4.1 (`tournament/delete-data` and `get-nilai` rely on it) — a Bun implementation that reads only the body will break those two endpoints.

---

## 15. Appendix — Edge view ⇒ controller data keys

| View | Rendered by | Data keys supplied |
|---|---|---|
| `index.edge` | route closure `/` | – (gets `activeTournament` from middleware) |
| `tournament/index.edge` | `TournamentController.index` | `tournamentList` |
| `tournament/create.edge` | `TournamentController.create` | – |
| `tournament/edit.edge` | `TournamentController.edit` | `tournament` |
| `kategori/index.edge` | `KategoriController.index` | `typeList`, `kategoriSeniList` |
| `kategori/create_seni.edge` | `KategoriController.createSeni` | – |
| `kategori/edit_seni.edge` | `KategoriController.editSeni` | `kategori` |
| `peserta/tanding.edge` | `PesertaController.tanding` | `pesilatList` |
| `peserta/seni.edge` | `PesertaController.seni` | `pesilatList` |
| `peserta/official.edge` | `PesertaController.official` | `officialList` |
| `peserta/create.edge` | `PesertaController.create` | `kontingenList`, `kelasList`, `seniList`, `jabatanList`, `type` |
| `peserta/edit.edge` | `PesertaController.edit` | `pesilat`, `kontingenList`, `kelasList`, `seniList`, `jabatanList`, `type` |
| `peserta/create-group-tanding.edge` | `PesertaController.createGroup` | `type`, `kelasList`, `kontingenList` |
| `peserta/create-group-seni.edge` | `PesertaController.createSeniGroup` | `type`, `kategoriList`, `kontingenList` |
| `undian/tanding.edge` | `UndianController.tanding` | `kelasList`, `kelas`, `pesilatList`, `undian`, `pesilatNamaList`, `jumlahPeserta`, `templateBagan` |
| `undian/seni.edge` | `UndianController.seni` | `kategoriSeniList`, `kategori`, `pesilatList`, `undian`, `pesilatNamaList`, `jumlahPeserta`, `templateBagan` |
| `undian/bagan.edge` | `UndianController.bagan` | `templateBagan` |
| `jadwal/tanding.edge` | `JadwalTandingController.jadwalTanding` | `kelasList`, `kelas`, `rondePertandinganList`, `gelanggangMap` |
| `jadwal/seni.edge` | `JadwalSeniController.jadwalSeni` | `kategoriList`, `pertandinganList`, `kategori`, `poolMap` |
| `rekap/rekap-juara.edge` | `JadwalTandingController.rekapJuara` | `kelasList`, `tournament_id`, `tournament`, `juaraList` |
| `rekap/rekap-medali.edge` | `JadwalTandingController.rekapMedali` | `tournament`, `rekapMedali` |
| `rekap/rekap-medali-seni.edge` | `JadwalTandingController.rekapSeni` | **file missing** (only `tournament`) |
| `seni/jadwal.edge` | `JadwalSeniController.lihatJadwal` | `nomor_pool`, `pertandinganList` |
| `tanding/admin.edge` | `TandingController.gelanggang` | `nomor_gelanggang`, `halaman`, `pertandinganList`, `pertandinganAktif` |
| `tanding/<dewan / display / juri / timer>.edge` | `TandingController.halaman` | `nomor_gelanggang`, `pertandingan`, `tournament`, `request_params`, `current_url` |
| `seni/admin.edge` | `SeniController.pool` | `nomor_pool`, `halaman`, `pertandinganList`, `pertandinganAktif` |
| `seni/<tunggal / ganda / regu>/<dewan / display / juri / timer>.edge` | `SeniController.halaman` | `nomor_pool`, `pertandingan`, `tournament`, `request_params` (no `current_url`) |
| `layouts/layout.edge` | all admin views | `activeTournament` (shared), `route`, `url`, `csrfToken`, `style`, `script` globals |
| `layouts/pertandingan.edge` | all live-screen views | `title`, `pertandingan.id`, `tournament.id`, `csrfToken`, `current_url`, `request_params` |
| `layouts/gelanggang.edge` | `tanding/admin.edge`, `seni/admin.edge` | `csrfToken` |

Controller → service/model calls (for dependency-aware porting; services are out of this document's scope but these are the entry points):
`TournamentController` → `TournamentService.{getTournamentList,createTournament,updateTournament,deleteTournament,deleteTournamentData,activateTournament,uploadImage}`, `KategoriService`, models `Tournament,Kontingen,Kelas,KategoriSeni,Pesilat,PesilatSeni`, `Database.beginTransaction`, `App/DTO/seed_data.json`.
`KategoriController` → `KategoriService.*`, model `KategoriSeni`, `underscore.string`.
`PesertaController` → `PesilatService.{getPesilatTandingList,getPesilatSeniList,getOfficialList,createPesilat,createPesilatSeni}`, `KategoriService.*`, models `Pesilat,PesilatSeni,Official,Kelas,Kontingen,Jabatan,KategoriSeni`, `underscore`.
`UndianController` → `UndianService.{undi,collectPesertaUndian}`, models `Undian,Pesilat,PesilatSeni,Kelas,KategoriSeni,Kontingen,Setting,PesertaUndian,Tournament`, `exceljs`, `dayjs`, `underscore`.
`JadwalTandingController` → `PertandinganService.{generateJadwal,getPertandinganList,getBracketInfo}`, `TandingService.getInfoRonde`, `RekapService.{getKelasList,getRekapJuara,getRekapMedali}`, models `Undian,PesertaUndian,Kelas,Pertandingan`, `Database`, `fs`, `easy-template-x`.
`JadwalSeniController` → `PertandinganService.{getPertandinganSeniList}`, models `Undian,PesertaUndian,KategoriSeni,PertandinganSeni,Tournament`, `fs`, `easy-template-x`, enum `PertandinganStatus`.
`TandingController` → `PertandinganService.{getPertandinganGelanggang,getPertandinganAktif}`, `TandingService.getInitDataPertandingan`, model `Pertandingan`, `moment`, `puppeteer`, enum `TandingHalaman`.
`SeniController` → `PertandinganService.{getPertandinganPool,getPertandinganSeniAktif,getTipeSeni}`, `SeniService.getInitDataPertandinganSeni`, model `PertandinganSeni`, enum `SeniHalaman`.
`FileController` → none (framework `response.attachment`).
