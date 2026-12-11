# Live screens port spec — tanding & seni (Edge + jQuery → React + socket.io-client)

Status: specification for workstreams `live-tanding` / `live-seni` in
`docs/REACT_FULL_MIGRATION.md:133-145` (pages 24–34). Read-only with respect to
code; this file is the only deliverable.

- **Frozen inputs**: `resources/views/layouts/{pertandingan,gelanggang,layout}.edge`,
  `resources/views/tanding/*.edge`, `resources/views/seni/**/*.edge`,
  `resources/views/partials/{mustache,pengumuman,flash}.edge`,
  `public/pertandingan/**`, `public/js/digisilat-admin.js`.
- **Frozen wire contract**: `src/realtime/contract.ts` (event names, payloads,
  room names) and `src/realtime/handlers.ts` (transport behaviour). Event names,
  payload keys, handshake query and room template must not change: the legacy
  bundle in `public/pertandingan/socket.io.min.js` (Socket.IO **v4.1.2**) is the
  parity oracle until it is deleted.
- **Server of record**: `src/http/handlers/{tanding,seni}.ts`,
  `src/domain/{tanding-live,seni-live,jadwal-seni}.ts`,
  `src/domain/payloads/{tanding,seni}.ts`.
- **Analysis authority**: `docs/audit/03-tanding-engine.md` (tanding),
  `docs/audit/04-seni-engine.md` (seni), `docs/audit/05-realtime.md` (socket,
  client modules, timer semantics).
- **Objective**: same URLs, same CSS/markup classes, same socket contract, same
  visible numbers; remove Edge, jQuery, underscore, easytimer, mustache, vex,
  jquery-confirm, html2canvas from these screens.

---

## 0. Summary matrix

`type` is the Socket.IO handshake `type` (the room prefix), **not** a URL
segment. `pid` = `pertandingan.id` of the running match resolved by the server.

| URL | Match type | Role | Emits | Listens | Key UI components |
|---|---|---|---|---|---|
| `/tanding/gelanggang/:nomor_gelanggang` | `tanding` | admin (gelanggang) | `refresh-pertandingan` (bare id) | none (admin pages never register `refresh`; `layouts/gelanggang` does not load `globals.js`) | DataTable schedule, Mulai/Hentikan per row, "Pertandingan Berjalan" card, halaman links, pengumuman modal |
| `/tanding/gelanggang/:n/dewan` | `tanding` | dewan | `get-data-pertandingan` | `data-pertandingan`, `pengumuman-pemenang` (dead C→C) | printed dewan sheet, 5×3×3 score grid, winner block, Pengumuman + Export PDF |
| `/tanding/gelanggang/:n/display` | `tanding` | display | `get-data-pertandingan` | `data-pertandingan`, `kontrol-ronde` (bare number), `timer-command`, `refresh` | scoreboard, per-juri votes, round highlight, winner glow, count-down clock |
| `/tanding/gelanggang/:n/juri` | `tanding` | juri (1 of 5) | `get-data-pertandingan`, `input-skor`, `hapus-skor`, `koneksi-juri` (dead) | `data-pertandingan`, `kontrol-ronde` | juri-number modal, 3-round grid, point/combo/penalty pads, Hapus per side |
| `/tanding/gelanggang/:n/timer` | `tanding` | timer | `get-data-pertandingan`, `kontrol-ronde`, `timer-command`, `pengumuman-pemenang` (dead, no button) | `data-pertandingan`, `kontrol-ronde` | clock, START/PAUSE/RESET, set/presets, round counter ±1 |
| `/seni/pool/:nomor_pool` | `seni` (admin room only) | admin (pool) | `refresh-pertandingan` | none | DataTable pool schedule, Mulai/Hentikan, active-match card, halaman links |
| `/seni/pool/:p/dewan` | `tunggal` \| `ganda` \| `regu` | dewan | `get-data-pertandingan-seni`, `seni-pengumuman-skor` | `data-pertandingan-seni`, `refresh` | printed dewan sheet per type, Pengumuman Skor, Export PDF |
| `/seni/pool/:p/display` | `tunggal` \| `ganda` \| `regu` | display | `get-data-pertandingan-seni` | `data-pertandingan-seni`, `timer-command`, `refresh` | scoreboard per type, publish reveal, count-up clock |
| `/seni/pool/:p/juri` | `tunggal` \| `ganda` \| `regu` | juri (1 of 5) | `get-data-pertandingan-seni`, type-specific score events, `set-diskualifikasi`, penalty resets, `detilkoneksijuri` (dead, regu only) | `data-pertandingan-seni` | juri-number modal, jurus grid (14/12) or ganda component pad, penalties, DIS confirm |
| `/seni/pool/:p/timer` | `tunggal` \| `ganda` \| `regu` | timer | `timer-command` | none (module listens to nothing; it still shares the room) | RESET (confirm), START, PAUSE, hidden count-up clock |
| `/pertandingan/jadwal/seni` | — (no socket data) | operator schedule | `refresh-pertandingan` only when a `data-aktif` exists (jadwal page has none ⇒ never) | none | pool cards, Atur/print links |
| `/pertandingan/lihat-jadwal/pool/:p` | — | print view | none | none | read-only pool table (`seni/jadwal.edge`) |

`refresh` reaches every live screen because `DigiSilat.createSocket()` installs
the global listener (`public/pertandingan/common/globals.js:125-132`); it is a
full `window.location.reload()` and is **not** used by the admin/jadwal pages
(`layouts/gelanggang` loads only `socket.io.min.js` + `js/digisilat-admin.js`,
`resources/views/layouts/gelanggang.edge:68-70`).

---

## 1. Shared infrastructure

### 1.1 Layouts and script surface

`layouts/pertandingan.edge` is the live-screen layout:

- hidden inputs: `pertandingan_id`, `tournament_id`, `csrf`
  (`resources/views/layouts/pertandingan.edge:36-38`); the match id is the
  **running match** resolved by the handler, so every screen is match-scoped even
  though the URL is arena-scoped.
- CSS: Bootstrap, `assets/css/application.css`, `assets/css/helper.css`,
  `sticky-footer-navbar.css`, `dist/css/custom.css`, vex, jquery-confirm
  (`layouts/pertandingan.edge:12-19`); `starter-template.css` is added per screen
  (e.g. `tanding/display.edge:2-9`, `tanding/juri.edge:2-4`).
- JS order: jQuery → bootstrap → DataTables → select2 → socket.io **4.1.2** →
  html2canvas → underscore → dayjs → `common/{utils,socketEvent,model,globals}.js`
  → `helpers.js` (0 bytes) → serialize-object → vex → jquery-confirm → mustache →
  `js/digisilat-admin.js` (`layouts/pertandingan.edge:54-74`).
- global reason dictionary: `window.sudut = ["Merah","Biru"]`,
  `window.alasanKemenangan = [...]` (`layouts/pertandingan.edge:42-53`; identical
  in `layouts/gelanggang.edge:47-57`).

`layouts/gelanggang.edge` is used by the two operator pages
(`tanding/admin.edge:1`, `seni/admin.edge:1`): admin CSS (`/css/app.css`,
`/css/digisilat-admin.css`), DataTables, vex, select2, odometer, bracket,
underscore, socket.io, mustache, `digisilat-admin.js` (`gelanggang.edge:58-70`).
It does **not** load `globals.js`, `easytimer`, `html2canvas` or dayjs.

`layouts/layout.edge` is the admin shell; it is not a live screen and is out of
scope except that it also loads socket.io + `digisilat-admin.js`
(`layouts/layout.edge:176-178`) and includes `partials/mustache`
(`:182`).

`partials/flash.edge` is not included by any live screen (only admin pages, e.g.
`jadwal/tanding.edge:106`, `jadwal/seni.edge:82`); the live port does not need it.

### 1.2 URL → handler → locals

| URL | Handler | View | Locals (server → screen) |
|---|---|---|---|
| `/tanding/gelanggang/:nomor_gelanggang` | `TandingController.gelanggang` (`src/http/handlers/tanding.ts:110-123`; route `src/routes/manifest.ts:86`) | `tanding.admin` | `nomor_gelanggang`, `halaman` (`TANDING_HALAMAN_LIST`, `src/domain/tanding-live.ts:114-119`), `pertandinganList`, `pertandinganAktif` (`getTandingGelanggangPage`, `tanding-live.ts:656-669`; active = row with `status.name === 'BERJALAN'`) |
| `/tanding/gelanggang/:n/:halaman` | `TandingController.halaman` (`tanding.ts:132-158`; manifest `:87`) | `tanding.dewan\|display\|juri\|timer` | `nomor_gelanggang`, `pertandingan`, `tournament`, `request_params` (query), `current_url` (path+query). `:halaman` is whitelisted `dewan|display|juri|timer` (`tanding.ts:136-138`); no running match ⇒ **404** (`tanding.ts:140-141`) |
| `POST /pertandingan/jadwal/mulai-pertandingan` | `TandingController.mulaiPertandingan` (`tanding.ts:163-175`) | 302 → `/pertandingan/jadwal/tanding` | form: `id`, `nomor_gelanggang`, `status?` |
| `POST /tanding/pengumuman-pemenang` | `TandingController.pengumumanPemenang` (`tanding.ts:179-190`) | JSON `{success:true}` | `pertandingan_id`, `sudut`, `alasan`, `skor_merah`, `skor_biru` |
| `POST /tanding/pengumuman-pemenang-baru` | `TandingController.pengumumanPemenangBaru` (`tanding.ts:196-211`) | 302 to same-origin `url` (fallback `/`) | `pertandingan_id`, `sudut`, `alasan_kemenangan`, `poin_merah`, `poin_biru`, `pemenang_juri_<n>`, `url` |
| `POST /pertandingan/export-pdf` | `TandingController.exportToPdf` (`tanding.ts:223-240`) | `application/octet-stream` PDF, no `Content-Disposition` | `printed_url` (same-origin path, SSRF-guarded) |
| `/seni/pool/:nomor_pool` | `SeniController.pool` (`src/http/handlers/seni.ts:161-174`; manifest `:92`) | `seni.admin` | `nomor_pool`, `halaman` (`SENI_HALAMAN_LIST`, `src/domain/jadwal-seni.ts:71-77`), `pertandinganList`, `pertandinganAktif` (`getSeniPoolData`, `jadwal-seni.ts:336-347`) |
| `/seni/pool/:p/:halaman` | `SeniController.halaman` (`seni.ts:175-197`; manifest `:93`) | `seni.<tunggal\|ganda\|regu>.<dewan\|display\|juri\|timer>` | `nomor_pool`, `pertandingan`, `tournament`, `request_params`, `current_url`. `:halaman` whitelisted (`seni.ts:181-182`); match resolved by `getSeniPageData` (`jadwal-seni.ts:362-383`): running match, else the most recently published `SELESAI` row, else 404 |
| `POST /seni/jadwal/mulai-pertandingan` | `SeniController.mulaiPertandingan` (`seni.ts:198-217`; manifest `:91`) | 302 → `/pertandingan/jadwal/seni` | `id`, `nomor_pool`, `status?` |
| `/pertandingan/jadwal/seni` | `JadwalSeniController.jadwalSeni` (`seni.ts:74-80`) | `jadwal.seni` | page 19/34, owned by `pages-jadwal` |
| `/pertandingan/lihat-jadwal/pool/:nomor_pool` | `JadwalSeniController.lihatJadwal` (`seni.ts:132-139`; manifest `:81`) | `seni.jadwal` | `nomor_pool`, `pertandinganList` (already mapped strings) |
| `GET /pertandingan/cetak-jadwal/pool/:nomor_pool` | `JadwalSeniController.cetakJadwal` (`seni.ts:113-130`; manifest `:80`) | DOCX | query `kategori?` |
| `GET /pertandingan/cetak-jadwal/all-pool` | `JadwalSeniController.cetakSemuaJadwal` (`seni.ts:141-157`; manifest `:82`) | DOCX | query `kategori?` |

Tanding resolution: the *active tournament* comes from the request context
(`ctx.activeTournament`; no active tournament ⇒ 302 `/tournament`,
`tanding.ts:111-112`), then `getPertandinganAktif(venue, tournamentId)`
(`tanding-live.ts:677-685`). Seni resolution: `nomor_pool` rows of the active
tournament, then `status.name` (`getSeniPoolData`, `jadwal-seni.ts:336-347`), then
`getTipeSeni(kategori)` (`seni-live.ts:146-163` — exact uppercase `jenis` first,
then name sniff, default `ganda`; this fixes the legacy comma-operator bug,
audit 04 B1). The render locals deliberately keep the legacy view-visible field
names (`pertandingan.merah.nama`, `pertandingan.kelas.nama`,
`pertandingan.pesilat.nama`, `pertandingan.kontingen.nama`,
`tournament.logo_1/…`). The React loader must reproduce this shape, not the
normalised DB rows.

### 1.3 Socket transport, handshake and rooms

Source of truth: `src/realtime/contract.ts` + `docs/audit/05-realtime.md`.

- Path `/socket.io/`, default transports polling→websocket, no auth, no CORS
  (`contract.ts:17-27`; audit 05 §5). The rewrite server is socket.io 4.8.x and
  wire-compatible with the 4.1.2 client (`contract.ts:11-13`); the SPA uses
  `socket.io-client@4.8.4` (`web/package.json:19`).
- Handshake query: `type`, `pertandinganId`, `name`; only `type` and
  `pertandinganId` are read, `name` is informational (`contract.ts:19-25`,
  `handlers.ts:419-426`). `type` values: `tanding`, `tunggal`, `ganda`, `regu`,
  `seni` (`contract.ts:502`).
- Room: `` `${type}-${pertandinganId}` `` (`contract.ts:507-509`). One room per
  **match**, shared by all five juri + dewan + timer + display of that match.
- Every screen creates the socket through `DigiSilat.createSocket(type, name, pid)`
  (`globals.js:133-138`) → `io({query:{type,name,pertandinganId}})`; the global
  `connect` logger and `refresh → window.location.reload()` are installed for
  every screen (`globals.js:125-132`).
- S→C payloads are broadcast to the room derived from the **payload**
  `pertandinganId` (fix vs legacy connection room, `contract.ts:30-48`;
  `handlers.ts:224-226`). `timer-command` is the exception: no `pertandinganId`
  from production timers, so it relays to the sender's handshake room; a payload
  id wins when present (`handlers.ts:266-272`).
- `refresh-pertandingan` carries a **bare id** and fans `refresh` out to every
  room named exactly `<known type>-<id>` (`handlers.ts:284-294`).
- Dead events still emitted by legacy code: `koneksi`, `koneksi-juri`,
  `detilkoneksijuri`, `pengumuman-pemenang`, `get-data-turnamen`,
  `simpan-data-turnamen`, `pengumuman`, `refreshTunggal`, `refreshGanda`,
  `refreshRegu` (`contract.ts:482-493`). They are safe no-ops server-side. The
  React port must **not** re-emit them (except as a compatibility note), but must
  also not expect any reply.

### 1.4 Client module map

| Screen | Module | Handshake `name` | Notes |
|---|---|---|---|
| tanding dewan | `tanding-admin.js` | `"Tanding Dewan"` | despite the name, it is the dewan script (`tanding/dewan.edge:464`) |
| tanding display | `tanding-display.js` | `"Tanding Display"` | easytimer count-down |
| tanding juri | `tanding-juri.js` | `"Tanding Juri"` | no easytimer |
| tanding timer | `tanding-timer.js` | `"Tanding Timer"` | easytimer count-down |
| seni dewan | `tunggal-admin.js` / `ganda-admin.js` / `regu-admin.js` | `"… Dewan"` | publish button is global (`globals.js:214-219`) |
| seni display | `{type}-display.js` | `"… Display"` | easytimer count-**up** |
| seni juri | `{type}-juri.js` | `"… Juri"` | |
| seni timer | `{type}-timer.js` | `"… Timer"` | never fetches data |
| operator gelanggang | `public/js/digisilat-admin.js:442-458` | `"gelanggang"` | type `tanding`/`seni`; joins room of the **first** start button id |

`setup.js` and `{tunggal,ganda,regu}-kontrol.js` are orphaned (no view includes
them) and can be deleted at cut-over (audit 05 §0, §8.3).

### 1.5 CSS/markup vocabulary that must survive

Shared live classes (defined in `public/pertandingan/assets/css/application.css`
and `helper.css`):

- print sheet: `.printed-container-15` (`application.css:48`), `.html-content`,
  `.printed-container`, `.f-9/10/13/15/16`, `.v-middle`, `.p-r-5`.
- tanding arena colours: `.sisi-merah`, `.sisi-biru`, `.sisi-total`
  (`application.css:91-102`), win glow `.glow-img-danger` / `.glow-img-primary`
  (from **`glow-css@0.2.0` loaded from unpkg** in `tanding/display.edge:4-7`; it is
  the only CDN dependency of the layer and fails offline, audit 05 §6).
- `.table-noborder` (`public/css/digisilat-admin.css:22-28`), Bootstrap
  `table`, `table-bordered`, `table-condensed`, `bg-primary`, `bg-success`,
  `text-center`, `success/active/danger/info` row tints.
- screen-specific hooks listed per screen below. They are `js-…` prefixes plus
  `data-*` selectors; the frozen modules only work if the value encoding is
  preserved (`data-sudut="merah"|"biru"`, `data-ronde="1|2|3|total"`,
  `data-juri="1".."5"`, `data-tipe`, `data-nilai`, `data-jurus`, `data-hukuman`,
  audit 05 §8.2 invariants 4).

`/pertandingan/dist/css/custom.css` is linked by `layouts/pertandingan.edge:16`
but **does not exist in this tree** (`public/pertandingan/dist/` is absent). The
React shell should either stop linking it or add a tiny placeholder; the port
must not silently change spacing it never had.

### 1.6 Announcement modal, mustache and `get-nilai`

`partials/pengumuman.edge` and the inline copy in `tanding/dewan.edge:393-461`
are the same modal:

- form `form-pengumuman-pemenang` POSTs to
  `TandingController.pengumumanPemenangBaru` with `pertandingan_id`, `sudut`,
  `alasan_kemenangan`, `url` and a `.container-pengumuman` body
  (`partials/pengumuman.edge:8-34`).
- `digisilat-admin.js:721-770` fills `sudut` from `window.sudut` and
  `alasan_kemenangan` from `window.alasanKemenangan`, renders
  `#menangAngkaTemplate` with Mustache, and — only for **Menang Angka** — GETs
  `/pertandingan/get-nilai?pertandingan_id=…` and renders `#juriSeriTemplate` per
  tied judge (`digisilat-admin.js:744-766`; route `src/routes/manifest.ts:73`).
- The hidden `url` is rendered as `{{url}}` but the handlers never pass `url`
  (`tanding/dewan.edge:404`; audit 03 §8.4.10), so it is empty; the rewrite
  defaults the redirect target to `/` (`tanding-live.ts:526-533`, `:637`).
- `pengumumanPemenang` (JSON) is effectively unused by the frozen UI: the
  `data-url` on the buttons points at it (`tanding/admin.edge:102`,
  `tanding/dewan.edge:383`) but the click handler on
  `.js-gelanggang__pengumuman-pemenang` only opens the modal
  (`digisilat-admin.js:721-770`).

React replacement: one shared `PengumumanPemenangModal` used by the tanding
admin and dewan screens, with the same POST + CSRF and the `get-nilai` fetch.

### 1.7 Operator "Mulai/Hentikan" + refresh choreography (must be preserved)

`public/js/digisilat-admin.js:591-637`:

1. Click `.js-gelanggang__mulai-pertandingan` (tanding) or
   `…-seni` (seni).
2. `$.ajax POST` to the button's `data-url` with `_csrf` (`window._csrf` from
   `.wrapper[data-csrf]`, `digisilat-admin.js:5-9`), `id`,
   `nomor_gelanggang`/`nomor_pool`, `status` (only "Hentikan" has one).
3. On success: `socket.emit('refresh-pertandingan', aktifId)` where `aktifId =
   $(this).data("aktif")` — the **previously active** match id, rendered from
   `pertandinganAktif.id` (`tanding/admin.edge:53,55`; `seni/admin.edge:41,43`);
   then `window.location.reload()`.
4. Server flips statuses (`tanding-live.ts:434-487`; seni start in
   `jadwal-seni.ts` + `seni-live.ts:252-274`), fans `refresh` out
   (`handlers.ts:284-294`), and every live page reloads. Since the URL is
   arena/pool-scoped, the reload re-resolves the now-running match.

The admin socket is opened with `type` `'tanding'` or `'seni'` and pid = the first
button's `data-id` (`digisilat-admin.js:442-458`). The `seni-<id>` room never
receives `data-pertandingan-seni` (the screens live in `tunggal-<id>` etc.),
which is exactly why the rewrite's `refresh-pertandingan` fan-out matches **all**
known room types (`contract.ts:41-48`).

React: `useOperatorSocket` must still open `type: 'seni'` for the pool page (or
any type — only the id matters for the fan-out) and emit the **old** active id;
`refresh` should re-run the loader / remount the screen by match id rather than
`location.reload()` (but a hard reload is parity-safe).

---

## 2. Shared React architecture

### 2.1 Routes and ownership

- Keep the exact legacy URLs in TanStack Router:
  `/tanding/gelanggang/$nomorGelanggang`,
  `/tanding/gelanggang/$nomorGelanggang/$halaman`,
  `/seni/pool/$nomorPool`, `/seni/pool/$nomorPool/$halaman`.
- Add area keys to `src/http/react-manifest.ts` (`REACT_AREA_PATHS`): e.g.
  `live-tanding` → the five tanding paths; `live-seni` → the pool paths. The
  manifest matches **exact paths only** (`src/http/react-manifest.ts:1-28`), so
  the pattern support promised by `docs/REACT_FULL_MIGRATION.md:39-45` must land
  in the foundation phase before live screens can be owned; until then the
  screens stay on the legacy pipeline.
- Live screens use `PertandinganLayout`, not `AdminLayout`
  (`docs/REACT_FULL_MIGRATION.md:32-36`): it must load Bootstrap + the live
  CSS (`application.css`, `helper.css`, `starter-template.css`,
  `sticky-footer-navbar.css`, `digisilat-admin.css` for `.table-noborder`) and
  must not load the admin shell.

### 2.2 `/api/v2` screen loaders

Pattern: `src/api/screens/tournaments.ts` (pure `deps → data`, zod validation,
`/api/v2/screens/<name>`). Loaders to add (names proposed, owned by
`live-tanding` / `live-seni`):

| Loader | Returns |
|---|---|
| `GET /api/v2/screens/tanding/gelanggang/:nomor_gelanggang` | `{ role:'admin', nomor_gelanggang, tournament:{nama,tempat,waktu,logo_1,logo_2}, halaman:[{name,label,slug}], pertandinganList:[row], pertandinganAktif:row\|null, currentUrl }` — call `getTandingGelanggangPage` (`tanding-live.ts:656-669`) |
| `GET /api/v2/screens/tanding/:nomor_gelanggang/:halaman` | `{ role, nomor_gelanggang, pertandingan, tournament, request_params, forPrinted, initialPayload: TandingPayload\|null, currentUrl }` — call `getTandingHalamanData` (`tanding-live.ts:677-685`) + `getTandingMatchData` (`:306-313`) |
| `GET /api/v2/screens/seni/pool/:nomor_pool` | `{ role:'admin', nomor_pool, tournament, halaman, pertandinganList, pertandinganAktif, currentUrl }` — `getSeniPoolData` (`jadwal-seni.ts:336-347`) |
| `GET /api/v2/screens/seni/pool/:nomor_pool/:halaman` | `{ role, nomor_pool, tipe, pertandingan, tournament, forPrinted, initialPayload: SeniPayload\|null, currentUrl }` — `getSeniPageData` (`jadwal-seni.ts:362-383`) + `getSeniMatchData` (`seni-live.ts:218-223`) |
| `GET /api/v2/csrf` (existing) | `{data:{token}}` for the mutation helper (`src/api/csrf.ts`) |

Loader data is everything **server-resolved and URL-scoped**: ids, role, `tipe`,
tournament header, labels, logos, names, class/category/pool/performer numbers,
`for_printed`, `current_url`, CSRF, and (recommended) one initial socket payload
so the first paint is not empty. Socket events are the **only** source of live
changes (scores, round, timer, publish, DIS, winner); the loader must not poll.

Error mapping: no running match / unknown `:halaman` → loader `404` (mirrors
`TandingController.halaman`/`SeniController.halaman`); no active tournament →
`/tournament` redirect handled by the legacy GET today, so the loader can return
a typed `REDIRECT` error the route renders as navigation.

### 2.3 Hooks

```
usePertandinganSocket({ type, pertandinganId, name })
  - creates/keeps one socket.io-client v4 connection with query {type,name,pertandinganId}
  - room is server-side; expose emit typing from src/realtime/contract.ts
  - installs `refresh` → invalidate all screen queries and remount by match id
    (legacy did location.reload(); a hard reload is acceptable parity)
  - re-fetch on `connect` for every role (legacy only dewan/display did, audit 05 §4.2)
  - reconnect: socket.io-client defaults (reconnection ∞, delay 1s); re-emit the
    read event on reconnect

useMatchState(initialPayload)            // tanding reducer
useSeniMatchState(initialPayload)        // seni reducer
  - state = last `data-pertandingan(-seni)` payload, plus derived selectors
    (per-juri buckets, totals, votes, aggregate, DIS); never mutate payload

useTimer({ mode: 'tanding-countdown' | 'seni-countup' })
  - local clock only (server persists nothing, contract.ts:286-302)
  - exposes start/stop/reset/set, formatted `mm:ss` (legacy
    getTimeValues().toString().substring(3), audit 05 §6.3/§6.5)
  - emits `timer-command` objects exactly as the legacy module did:
      tanding: {command:'start'}, {command:'stop'}, {command:'reset'},
               {command:'set',countdown:N}
      seni:    same but `stop` = {command:'stop',countdown:elapsedSeconds}

useTimerRemote({ onCommand })            // display screens apply remote commands

useJuriSlot(storageKey)                  // selected 1..5; legacy loses it on reload
usePublishScore({ pertandinganId })      // emits seni-pengumuman-skor
useAnnouncement({ pertandinganId })      // modal + POST + get-nilai for seri
usePdfExport({ currentUrl })             // POST export-pdf with printed_url
useMatchStartStop({ onDone, onRefresh }) // POST mulai-pertandingan, then refresh(oldActiveId)
```

### 2.4 Component tree (shared shells)

```
LiveShell (PertandinganLayout)
├── TandingGelanggangScreen          (admin)
│   ├── DataTable<ScheduleRow>       (react-data-table-component)
│   ├── StartStopButton
│   └── PengumumanPemenangModal
├── TandingDewanScreen
│   ├── TournamentHeader + MatchMeta
│   ├── DewanScoreGrid (5 judges × 3 rounds × 3 columns)
│   ├── WinnerBlock
│   └── PrintActions (PengumumanPemenangModal, ExportPdfButton)
├── TandingDisplayScreen
│   ├── TournamentHeader
│   ├── ContraScoreHeader / BigScore
│   ├── JudgeRoundGrid, JudgeVotes, RoundHighlight
│   ├── TimerClock (count-down)
│   └── WinnerGlow
├── TandingJuriScreen
│   ├── JuriIdentityBar (number + round)
│   ├── JuriRoundGrid
│   ├── ScorePad (1/2/3, 1+1/1+2/1+3, −1/−2/−5/−10, Hapus)
│   └── JuriNumberModal
├── TandingTimerScreen
│   ├── TimerClock (hidden on this page in legacy, see §3.5)
│   ├── TimerControls (start/pause/reset/set/presets)
│   └── RoundControl (−1/+1)
├── SeniPoolScreen                   (admin)
├── SeniDewanScreen                  (one component, tipe prop)
│   ├── SeniSheetHeader
│   ├── TunggalReguDewanGrid | GandaDewanGrid
│   ├── PublishScoreButton + ExportPdfButton
│   └── SeniScoreSummary (juriTeratas/Terendah/totalNilai)
├── SeniDisplayScreen                (tipe prop)
├── SeniJuriScreen                   (tipe prop)
│   ├── JuriNumberModal
│   ├── TunggalReguJuriPad | GandaJuriPad
│   ├── PenaltyPad
│   └── DisqualifyDialog
└── SeniTimerScreen
```

Shared primitives: `Modal` (Bootstrap classes `modal fade pg-show-modal`),
`ConfirmDialog`, `TimerClock`, `DataTable`, `PdfButton`, `ScoreCell`,
`PenaltyCounter`, `JuriNumberSelect`.

### 2.5 Mutations

Reads via `/api/v2`; writes keep the legacy POST routes and shape
(`docs/REACT_FULL_MIGRATION.md:26-32`): use `web/src/lib/mutations.ts` (CSRF +
`FormData` + `_csrf`) and follow the 302 or consume JSON. Do **not** invent a
write API for `mulai-pertandingan`, `pengumuman-pemenang-baru` or `export-pdf`.

### 2.6 Print mode

`?for_printed=1` hides the action buttons (`tanding/dewan.edge:380-391`;
`seni/*/dewan.edge:301/271/329`). In React, `useSearch({for_printed})` must hide
the buttons **and** the screen must be fully rendered from the loader (including
the last `data-pertandingan` payload) without depending on the socket, because
the PDF renderer waits for `networkidle2` (`src/exports/pdf.ts:439-443`). Prefer
disabling the socket in print mode so the page is idle when Chromium prints.

---

## 3. Tanding screens

### 3.1 `/tanding/gelanggang/:nomor_gelanggang` — admin

1. **URL / renderer.** `TandingController.gelanggang` (`src/http/handlers/tanding.ts:110-123`;
   route `src/routes/manifest.ts:86`) → `tanding.admin` with the layout
   `layouts/gelanggang` (`resources/views/tanding/admin.edge:1`). Active match =
   `pertandinganList.find(status.name === 'BERJALAN')` (`tanding-live.ts:666-668`).
2. **DOM/CSS to preserve.** `.container-fluid.p-0`; `.row.mb-2.mb-xl-3` header
   `Gelanggang {{nomor_gelanggang}}` + back link (`admin.edge:4-12`); card with
   `table.table.table-striped.datatables-pertandingan` and headers
   `No Partai | Kelas | Sudut Merah | Sudut Biru |` (`:20-30`); per row buttons
   `.js-gelanggang__mulai-pertandingan` with `data-url`,
   `data-id="{{pertandingan.id}}"`, `data-aktif="{{pertandinganAktif.id}}"`,
   `data-type="tanding"`, `data-nomor-gelanggang="{{nomor_gelanggang}}"`,
   plus `data-status="BELUM_DIMULAI"` on the Hentikan variant (`:52-56`);
   "Pertandingan Berjalan" card (`:66-124`), announcement button with
   `data-pertandingan`/`data-url` (`:102`), halaman link table (`:112-117`);
   `@include('partials/pengumuman')` (`:128`).
3. **Socket lifecycle.** `digisilat-admin.js:442-458`: `type:'tanding'`,
   `name:'gelanggang'`, `pertandinganId` = **first** start button's `data-id`;
   room `tanding-<first id>`. No data listener, no `refresh` listener. Emits
   `refresh-pertandingan` with the bare previous active id after a successful
   start/stop (`digisilat-admin.js:591-613`), guarded by
   `if (socket && aktifId)`.
4. **Client state.** None beyond the modal. Start sends `{id, nomor_gelanggang,
   status?}`; no `status` ⇒ start (server resets other `BERJALAN` rows of the
   venue and sets `BERJALAN`, `tanding-live.ts:445-467`); Hentikan sends
   `status:"BELUM_DIMULAI"`. Announcement modal state in §1.6.
5. **jQuery/plugins.** DataTables `.datatables-pertandingan`
   (`digisilat-admin.js:31-40`), `$.ajax` + `_csrf`
   (`digisilat-admin.js:594-637`), Bootstrap modal, Mustache templates, vex not
   used on this page.
6. **React plan.** Loader `/api/v2/screens/tanding/gelanggang/:n`; `DataTable`
   with the same column order/labels; `StartStopButton` posting via
   `useMatchStartStop`; `PengumumanPemenangModal`; `useOperatorSocket` only for
   `refresh-pertandingan`. No live match state comes over the socket here.
7. **Print/PDF.** None on this page; the dewan screens own the print actions.
8. **Checklist / quirks.** Keep `data-aktif` semantics (old active id, may be
   empty on first match ⇒ no emit); keep "Hentikan" as `BELUM_DIMULAI`; rows with
   no `merah`/`biru` render `BYE` (`admin.edge:37-48`); table shows every match of
   the venue, including `SELESAI` (no action rendered); `nomor_gelanggang` is a
   string URL param but posts as `data-nomor-gelanggang`; DataTables search/sort
   is replaced by RDT.

### 3.2 `/tanding/gelanggang/:n/dewan` — dewan

1. **URL / renderer.** `TandingController.halaman` (`tanding.ts:132-158`) →
   `tanding.dewan` (`resources/views/tanding/dewan.edge`). Locals: `pertandingan`,
   `tournament`, `request_params` (query, incl. `for_printed`), `current_url`.
   Missing running match = 404 (`tanding.ts:140-141`). Announcement does **not**
   change status, so the page keeps resolving after a winner is announced
   (`tanding-live.ts:59-64`).
2. **DOM/CSS.** `#container` (`dewan.edge:4`), `#printed.printed-container-15.html-content`
   (`:5`); header logos + `#nama-turnamen`, `#tempat-turnamen`,
   `#waktu-turnamen` (`:7-27`); meta cells
   `.js-data-pertandingan__kelas-gender` (`:40`), `__nomor-partai` (`:45`),
   `__merah-nama`/`__merah-kontingen` (`:57,62`),
   `__biru-nama`/`__biru-kontingen` (`:73,78`); two `.tanding-admin.table`
   grids: per-round cells
   `.js-nilai-pertandingan[data-tipe="nilai|jatuhan|minus"][data-juri][data-ronde][data-sudut]`
   (`:123-227`) and totals `[data-tipe="total"]` with `data-ronde="1|2|3|total"`
   (`:257-308`); date `.js-current-date` (`:320`); winner block
   `.js-pemenang__sudut|__nama|__kontingen|__alasan` (`:330-345`); signature table
   (`:351-373`); actions hidden for print (`:380-391`) with
   `.js-gelanggang__pengumuman-pemenang`, `.js-dewan-tanding__save-pdf` and
   `form[name="export-pdf-form"]` (`:387-390`); inline pengumuman modal
   (`:393-461`).
3. **Socket.** Handshake `type:'tanding'`, `name:'Tanding Dewan'`, pid hidden
   input (`tanding-admin.js:31`); room `tanding-<pid>`. On `connect` emits
   `get-data-pertandingan {pertandinganId}` (`tanding-admin.js:33-36`). Listens
   `data-pertandingan` (`:37-51`, renders header + all judges + winner block) and
   the dead `pengumuman-pemenang` (`:52-58`, nothing emits it).
4. **Client state.** `new DigiSilat.State.Dewan()` = `{ronde:1, dewanJuri:{}}`
   (`globals.js:116-119`). For each judge key: `new DigiSilat.Juri(key)`,
   `penilaian = data.dewanJuri[key].penilaian`, then per round/side
   `juri.getNilai(sudut, ronde)` → `{poin, minus, totalRonde, total, jatuhan,
   nilaiPoin}` and cells get `array.join(",")` / numbers (`tanding-admin.js:4-27`;
   buckets in `globals.js:16-58`). Winner block only when
   `data.pemenang == "MERAH" || "BIRU"`, with `data.alasan_kemenangan` fallback
   `"-"`, and `updated_at` printed into `.js-current-date`
   (`tanding-admin.js:47-50,81-102`).
5. **jQuery/plugins.** underscore `_.keys/_.each/_.filter`; direct `.text()`
   loops; Bootstrap modal + Mustache + `get-nilai` for the announcement
   (`digisilat-admin.js:721-770`); form submit for PDF.
6. **React plan.** `TandingDewanScreen` from the page loader; all five judges
   are read-only projections of the last payload (`useMatchState`); compute the
   same four buckets client-side (or share a helper with the display; do not change
   the visible strings). No emits except the announcement/PDF actions.
7. **Print/PDF.** `.js-dewan-tanding__save-pdf` sets
   `printed_url = location.href + "?for_printed=1"` and submits
   `form[name="export-pdf-form"]` to `POST /pertandingan/export-pdf`
   (`tanding-admin.js:104-109`; form `dewan.edge:387-390`). Server: Puppeteer
   viewport 1645×868, `networkidle2`, landscape Letter, scale 0.6, response
   `application/octet-stream` inline (`src/exports/pdf.ts:425-462`,
   `handlers/tanding.ts:223-240`). The `for_printed` render omits the buttons and
   form (`dewan.edge:380-391`). Announcement posts
   `form[name=form-pengumuman-pemenang]` to
   `/tanding/pengumuman-pemenang-baru` (`dewan.edge:400`).
8. **Checklist / quirks.** Preserve comma-joined point strings and the
   `jatuhan` rule (`nilaiString == "3" || "1+3"`); `pemenang` is the legacy
   sentinel `"-"` when unset (truthy!) but the dewan only enters the block for
   `MERAH/BIRU` (`tanding-admin.js:47`); `data.merah`/`data.biru` can be `null`
   or `{isBye:true}` and the legacy renderer crashes on `.nama`
   (`tanding-admin.js:75-78`; audit 03 §7 traps) — guard and render `BYE`/`-`;
   `.js-pemenang__point` is selected but has no element (`tanding-admin.js:57`) —
   drop; the inline modal duplicates `partials/pengumuman` — one React modal;
   the hidden `url` is empty — server defaults `/`.

### 3.3 `/tanding/gelanggang/:n/display` — display

1. **URL / renderer.** Same handler/view family; `tanding.display` with
   `starter-template.css` + `glow-css` CDN (`display.edge:2-9`).
2. **DOM/CSS.** Tournament header with logos and `{{tournament.nama}}` /
   `{{pertandingan.kelas.nama}}` (`display.edge:15-31`); contra table with
   `.js-tanding-display-merah-nama` / `-kontingen`, `.js-tanding-display-biru-nama`
   / `-kontingen` and `data-indikator-merah/biru="true"` on the name cells
   (`:35-48`); big score `.js-tanding-display-poin-merah` / `-biru` (`:39-44`);
   judge grid: header `data-indikator-merah/biru` + `data-juri`, body cells
   `.js-tanding-display__nilai[data-ronde="1|2|3|total"][data-juri][data-sudut]`
   and round labels `.js-tanding-display-ronde[data-ronde]` (`:53-130`); clock
   `.js-timer-clock` size 80px (`:138`). Colours come from `.sisi-merah`,
   `.sisi-biru`, `.sisi-total` and `.glow-img-danger/primary`.
3. **Socket.** Handshake `type:'tanding'`, `name:'Tanding Display'`, pid hidden
   (`tanding-display.js:106`); emits `get-data-pertandingan` on ready
   (`:101-106`); listens `data-pertandingan` (`:107-139`), `kontrol-ronde`
   (bare number, `:140-143`), `timer-command` (`:161-179`), plus global `refresh`.
4. **Client state.** `State.Display {ronde:1, dewanJuri:{}, countdown:0}`
   (`globals.js:111-115`). On each payload: header text, `state.dewanJuri`,
   `state.ronde`, all round totals and total per judge (`:36-41,118-132`);
   per-judge vote = `new DigiSilat.Juri(...).getRingkasanNilai()` — exactly one
   side gets `1` when its **grand total** is strictly greater, ties give 0
   (`globals.js:59-79`); `poinMerah/poinBiru` are the counts of judges voting each
   side, rendered big (`tanding-display.js:43-46,113-131`); round highlight:
   active `.js-tanding-display-ronde` green/white, others white/black
   (`:16-25,140-143`). `if (data.pemenang)` enters the winner branch even for the
   `"-"` sentinel; for `MERAH/BIRU` it appends " (Pemenang)", greys the loser
   `.display-name` (`dimgrey`), adds the glow class to the winner side, resets the
   total row cells to `sisi-total` then paints per-judge voters with
   `sisi-merah|sisi-biru` + `glow-img-*`, honours `data.hasil_seri`, and finally
   overwrites the vote counts with `data.skor_merah/skor_biru`
   (`tanding-display.js:57-99,134-138`; audit 05 §6.4).
   Timer (count-down, `countdown:true`, `tanding-display.js:145-159`):
   `start` → `timer.start({startValues:{seconds:state.countdown}})`; `stop` →
   `timer.stop()` (tanding `stop` carries no countdown, so it pauses from the last
   tick); `reset` → zero, stop, start (**leaves it running**); `set` → zero, set,
   start+stop (`:161-179`).
5. **jQuery/plugins.** underscore, CSS class/inline-style writes, easytimer
   `new easytimer.Timer({precision:"secondTenths", countdown:true})`
   (`tanding-display.js:145-159`), no dialogs.
6. **React plan.** `useMatchState` + `useTimer({mode:'tanding-countdown'})` +
   `useTimerRemote`; keep `.js-…` classes as `className` on the ported markup so
   CSS and any residual selectors keep working. `glow-css` must be vendored (or
   its two classes reimplemented) instead of unpkg for offline venues.
7. **Print/PDF.** None.
8. **Checklist / quirks.** `.js-tanding-display-table-pengumuman` is `.hide()`d
   but absent from the DOM (`tanding-display.js:28`) — drop; `.js-tanding-display-kelas`
   is set but the template uses `{{pertandingan.kelas.nama}}` (`display.edge:24`)
   — drop; clock shows `mm:ss` by `toString().substring(3)`
   (`tanding-display.js:152`); timer `stop` carries no countdown (tanding), so the
   display pauses from its own last tick — preserve; winner branch must be fixed
   to `pemenang === 'MERAH' || 'BIRU'` (sentinel is truthy); the vote counts are
   overwritten by `skor_*` once a winner exists — decide and document (parity says
   keep).

### 3.4 `/tanding/gelanggang/:n/juri` — juri

1. **URL / renderer.** Same handler/view family; `tanding.juri`. Optional
   `?nomor_juri=N` is rendered as a hidden input (`juri.edge:6-8`) but the legacy
   JS ignores it unless `input[name=nomorJuri]` exists — it does, so it is read
   (`tanding-juri.js:29`), yet the admin page links never add the param
   (audit 05 §1.3), so the modal is the normal path.
2. **DOM/CSS.** Header `JURI TANDING` + `{{tournament.nama}} /
   {{pertandingan.kelas.nama}}` (`juri.edge:13-14`); `#remot_nomor_juri`
   (`:26`), `#remot_ronde` (`:27`), `.js-tanding-juri__finish` (`:39-42`);
   names `{{pertandingan.merah.nama}} / {{pertandingan.merah.kontingen.nama}}`
   (`:59-63`); score cells
   `.js-tanding-juri__nilai[data-sudut][data-ronde][data-indikator="poin|minus|total"]`
   (`:78-107`) and totals `.js-tanding-juri__nilai-total[data-sudut]`
   (`:105-107`); keypad `.js-tanding-juri-tombol` with
   `data-indikator="plus"`, `data-sudut`, `data-poin`,
   optional `data-poin-string` (`:121-287`), delete
   `.js-tanding-juri-tombol-hapus[data-sudut]` (`:190-198`); juri modal
   `#modalJuri` with `.js-tanding-juri-modal-submit` (`:288-324`).
3. **Socket.** Handshake `type:'tanding'`, `name:'Tanding Juri'`, pid hidden
   (`tanding-juri.js:42-43`); room `tanding-<pid>`. Emits `koneksi-juri`
   (dead; `:37,66`), `get-data-pertandingan` (`:38,67`), `input-skor` (`:77-81`),
   `hapus-skor` (`:87-92`). Listens `data-pertandingan` (`:44-55`),
   `kontrol-ronde` (bare number, `:56-59`).
4. **Client state.** `State.Juri {nomorJuri:null, ronde:1, juri:{}}`
   (`globals.js:106-110`). Only its own slice is read:
   `data.dewanJuri[state.nomorJuri]`; missing slice ⇒ no-op (`:44-47`); after a
   payload the local `ronde` is `data.ronde` (`:53-54`). Button contract:
   `data-indikator === "plus" ? "+" : "-"`; `nilai = data.poin` (jQuery coerces to
   number); `nilaiString = data.poinString ?? data.poin`; wire object
   `new DigiSilat.Nilai(sudut, ronde, indikator, poin, nilaiString)`
   (`:72-81`; `globals.js:98-104`). Point values: `1/2/3`, combos
   `1+1→{nilai:2,nilaiString:"1+1"}`, `1+2→{3,"1+2"}`,
   `1+3→{4,"1+3"}`, penalties `-1/-2/-5/-10` (template
   `juri.edge:121-287`). Hapus sends the current local round and the side and the
   server removes the **last** matching entry. `.js-tanding-juri__finish` is
   `history.go(0)` (`:60`).
5. **jQuery/plugins.** jQuery `$(...).data()` coercion is load-bearing
   (`data-waktu`, `data-poin` numbers); `serializeObject` for the modal form
   (`:63`); underscore only in `globals.js`; no dialogs.
6. **React plan.** `TandingJuriScreen`: `useJuriSlot` (modal if absent, optional
   `?nomor_juri`), `useMatchState`, `ScorePad` (same order/labels/styles), emit
   through the typed socket. After every emit the server broadcast updates the
   page; do not optimistically mutate the score grid (legacy does not).
7. **Print/PDF.** None.
8. **Checklist / quirks.** Five juri share one room; no per-juri room
   (audit 05 §3.1) — a juri page still receives every payload but renders only
   its slice; `?nomor_juri` is supported by the template but unused by links —
   the React port may use it (deliberate small fix); the juri selection is lost on
   `refresh` reload (audit 05 §3.2); two tabs on the same number double-emit;
   `indikator` is stored but the server never interprets it (`contract.ts:62-63`);
   `nilaiString` union must be preserved.

### 3.5 `/tanding/gelanggang/:n/timer` — timer

1. **URL / renderer.** Same handler/view family; `tanding.timer` with
   `module_js` loading easytimer + `tanding-timer.js` (`timer.edge:79-82`).
2. **DOM/CSS.** `Kontrol Dan Timer Tanding` header (`timer.edge:5-10`); clock
   `.js-timer-clock` with `style="font-size:70px;display:none;"` (`:12`);
   `.js-timer-start`, `.js-timer-stop`, `.js-timer-reset` (`:16-22`);
   `.js-timer-add[data-time="120|60|30|10|300"]` (`:27-31`); manual
   `input[name="waktu-timer"]` + `.js-timer-set` (`:40-43`); round counter
   `#counterRonde` (`:59`); `.js-tanding-kontrol__modify-ronde[data-angka="1|-1"]`
   (`:67,72`).
3. **Socket.** Handshake `type:'tanding'`, `name:'Tanding Timer'`, pid hidden
   (`tanding-timer.js:6`); room `tanding-<pid>`. Emits `get-data-pertandingan`
   (`:13`), `kontrol-ronde {pertandinganId, ronde}` (`:31`), `timer-command`
   `{countdown, command:'set'}` (`:73`), `{command:'start'}` (`:77`),
   `{command:'stop'}` (**no countdown**, `:81`), `{command:'reset'}` (`:87`),
   `{countdown, command:'set'}` for presets (`:95`), and dead
   `pengumuman-pemenang` (`:35`, no button exists). Listens
   `data-pertandingan` (`:7-10`) and `kontrol-ronde` (`:38-41`).
4. **Client state.** `State.Timer {ronde:1, countdown:0}` (`globals.js:120-123`).
   Round `−1/+1` clamps locally to 1..3 and emits; the server re-clamps
   (`tanding-timer.js:17-32`; `tanding-live.ts:393-407`; `contract.ts:280-284`).
   Clock: easytimer `{precision:"secondTenths", countdown:true}`
   (`:52`); `state.countdown = timer.getTotalTimeValues().seconds`;
   display `getTimeValues().toString().substring(3)` (`:53-62`) → `mm:ss`.
   `set` = zero, set, start+stop; preset = set + start+stop + emit `set`; reset =
   zero, stop, start (no confirm on tanding) (`:64-96`).
5. **jQuery/plugins.** easytimer; jQuery `.data("time")`/`.data("angka")`;
   no confirm, no DataTables.
6. **React plan.** `TandingTimerScreen` + `useTimer({mode:'tanding-countdown'})`
   + `useTimerRemote` is **not** needed here (timer pages do not listen to the
   echo; audit 05 §2 `timer-command` consumers list only displays). Round control
   uses `RoundControl` emitting `kontrol-ronde`.
7. **Print/PDF.** None.
8. **Checklist / quirks.** The timer page's own clock is hidden (`display:none`)
   — preserve or deliberately show it (needs a decision; the operator currently
   cannot see the clock on this page); tanding `stop` carries **no** countdown
   (seni does); the timer page does not listen to `timer-command`, so the sender
   echo is ignored; no persistence — reload loses the clock (audit 05 §4.2);
   `.js-tanding-kontrol__pengumuman-pemenang` handler has no element — drop.

---

## 4. Seni screens

### 4.1 `/seni/pool/:nomor_pool` — admin

1. **URL / renderer.** `SeniController.pool` (`src/http/handlers/seni.ts:161-174`;
   route `manifest.ts:92`) → `seni.admin` with `layouts/gelanggang`
   (`resources/views/seni/admin.edge:1`). Locals `nomor_pool`, `halaman`,
   `pertandinganList`, `pertandinganAktif`; rows carry
   `kategori.nama`, `pesilat.nama`, `kontingen.nama`, `nomor_penampil`,
   `status.value`, `skor_akhir`.
2. **DOM/CSS.** `Pool {{nomor_pool}}` header + back link (`admin.edge:4-10`);
   `table.table.table-striped.datatables-pertandingan` with `Kategori | Nama |
   Kontingen | Nomor Penampil | Status | Nilai Akhir |` (`:18-49`); buttons
   `.js-gelanggang__mulai-pertandingan-seni` (`:41-43`, and the active row
   `:82-84`) with `data-url`, `data-id`, `data-nomor-pool`, `data-aktif` and
   `data-status` on Hentikan; active-match card (`:54-108`); halaman links
   (`:97-102`).
3. **Socket.** `digisilat-admin.js:452-457`: `type:'seni'`,
   `name:'gelanggang'`, pid = first start button; room `seni-<first id>`. Emits
   `refresh-pertandingan` after a successful POST (`:615-637`). No listeners.
4. **Client state.** Start posts `{id, nomor_pool, status?}`; no `status` ⇒
   start (server resets same pool rows of the active tournament,
   `jadwal-seni.ts` start scoping; `SeniController.mulaiPertandingan`,
   `seni.ts:198-217`); Hentikan posts `BELUM_DIMULAI`.
5. **jQuery/plugins.** DataTables, `$.ajax`, Bootstrap modal (Atur), no live
   widgets on this page (the start/stop flow is in `digisilat-admin.js`).
6. **React plan.** `SeniPoolScreen` with `DataTable`, `StartStopButton`,
   `useOperatorSocket`; loader `/api/v2/screens/seni/pool/:p`.
7. **Print/PDF.** None here; prints live on `/pertandingan/jadwal/seni` and the
   `lihat-jadwal`/`cetak-jadwal` routes.
8. **Checklist / quirks.** The `seni` room never receives score broadcasts
   (screens are in `tunggal/ganda/regu-<id>`; audit 05 §1.3) — only the refresh
   fan-out matters; `pertandinganAktif.id` may be empty on the first start ⇒ no
   refresh emit; table must keep `skor_akhir` raw or `-` (`admin.edge:38`);
   `status.value` is a server-mapped label.

### 4.2 `/seni/pool/:p/dewan` (tunggal / ganda / regu)

1. **URL / renderer.** `SeniController.halaman` (`seni.ts:175-197`) →
   `seni.<tipe>.dewan` where `tipe = getTipeSeni(kategori)`
   (`jadwal-seni.ts:362-383`). Locals: `nomor_pool`, `pertandingan` (row incl.
   `kategori`, `pesilat`, `kontingen`, `nomor_penampil`, `nomor_pool`,
   `skor_akhir`), `tournament`, `request_params`, `current_url`. A just-published
   (`SELESAI`) performance still resolves via the fallback so the published
   screens can be re-opened (`jadwal-seni.ts:354-383`).
2. **DOM/CSS.** Common: `#container`, `#printed.printed-container-15`, header
   logos/tournament (`tunggal/dewan.edge:3-25`; ganda/regu use a centred header
   without logos), `JENIS` + `POOL` + `NOMOR PENAMPIL` meta
   (`tunggal:26-48`; ganda `js-data-pertandingan__pool` `:23`;
   regu `#pool`/`#nomor-penampil` `:15-31`), participant/`KONTINGEN`
   (`tunggal:50-68`; ganda `.daftar-nama-pesilat` + `__kontingen`
   `:38-52`; regu `.daftar-nama-pesilat` + `#kontingen` `:40-56`), date
   `.js-current-date`, `HASIL PENAMPILAN` total, signature block, action block
   `@if(!request_params.for_printed)` with `.js-seni-pengumuman-skor` +
   `.js-dewan-tanding__save-pdf` and the hidden `export-pdf-form`
   (`tunggal:301-312`; `ganda:271-284`; `regu:329-342`).
   Type-specific grids:
   - tunggal: 5 rows × 14 jurus `.js-tunggal-admin__nilai[data-juri][data-jurus]`
     (+ `data-jurus="total"`), `.js-tunggal-admin__hukuman`,
     `.js-tunggal-admin__kemantapan`, `.js-tunggal-admin__nilai-total`,
     `.js-tunggal-admin__display-nilai-total`, `.js-tunggal-admin__total-nilai`
     (`tunggal/dewan.edge:96-112,188-250,268`).
   - ganda: three component tables `.js-nilai__nilai-serang-bela` /
     `__nilai-kemantapan` / `__nilai-penghayatan`, the 7 penalty counters
     `.js-hukuman__<keluar-garis|senjata-jatuh|senjata-tidak-jatuh|senjata-diluar-arena|senjata-tidak-sesuai|w-5|w-10>`
     each with a `<span>`, `.js-hukuman__nilai-hukuman`,
     `.js-nilai__nilai-total`, `.js-nilai__display-total`, `#total-nilai`
     (`ganda/dewan.edge:60-216,229`).
   - regu: 12 jurus `.nilai-kebenaran[data-juri][data-jurus]`,
     `.nilai-kebenaran-total`, penalty cells with **bare** classes
     `.keluar-garis|.salah-pakaian|.mengeluarkan-suara|.senjata-lepas|.w-5|.w-10`
     (each `<span>`), `.nilai-hukuman`, `.nilai-kekompakan`,
     `.display-total`, `.nilai-total`, `.total-nilai`
     (`regu/dewan.edge:82-163,171-270,288-300`).
3. **Socket.** Handshake `type:'<tipe>'`, `name:'… Dewan'`, pid hidden
   (`tunggal-admin.js:6`; `ganda-admin.js:6`; `regu-admin.js:6`); room
   `<tipe>-<pid>`. Emits `get-data-pertandingan-seni` on `connect`
   (`tunggal-admin.js:8-10`), and the global `.js-seni-pengumuman-skor` handler
   bound by `createSocket` emits `seni-pengumuman-skor {pertandinganId}`
   (`globals.js:214-219`) — one binding per page, so every dewan page publishes
   its own match. Listens `data-pertandingan-seni`
   (`tunggal-admin.js:11-14`, ganda `:11-14`, regu `:11-14`), plus global
   `refresh`.
4. **Client state.** `State.Dewan` (seni) `{dewanJuri:{}}` (`globals.js:205-207`).
   On payload:
   - tunggal: per judge, every `daftarNilai` jurus cell =
     `base + Σpengurangan` (0 if unknown), total column = sum of jurus,
     `.js-tunggal-admin__hukuman` = Σ penalty values (negative),
     `.js-tunggal-admin__kemantapan` = `juri.kemantapan`,
     `.js-tunggal-admin__nilai-total` = jurus + hukuman + kemantapan
     (`tunggal-admin.js:16-97`). When `data.skor_akhir != null`: mark
     `juriTeratas` cell label "(TERTINGGI)" red and `juriTerendah` "(TERENDAH)"
     blue, and print `totalNilai` (`:33-39`); print `tanggal_pertandingan` into
     `.js-current-date` (`:41-43`).
   - ganda: per judge, three components; each penalty cell = counter (but
     `w-5/w-10` render `-5`/`-10` if the counter > 0, else 0); total penalty =
     `"-" + Σ(counter × (w-10 ? 10 : 5))`; total = serang + kemantapan +
     penghayatan − penalties; DIS marks only that judge's cells `"DIS"`
     (`ganda-admin.js:16-77`); `skor_akhir` marks `juriTeratas` red,
     `juriTerendah` blue and prints `#total-nilai` (`:79-85`).
   - regu: like tunggal but with 12 jurus, `.nilai-kekompakan` = kemantapan,
     penalty counters are **incremented from the current DOM text**
     (`regu-admin.js:33-43`) — a re-render over the same payload inflates counts;
     DIS blanks all five judges (`:18-26,127-133`); `skor_akhir` marks top red,
     bottom blue, prints `.total-nilai` (`:54-60`).
5. **jQuery/plugins.** underscore, direct DOM writes, Bootstrap modal for the
   global publish button? No — `seni-pengumuman-skor` is a direct socket emit
   (`globals.js:214-219`); no confirm. PDF = form submit.
6. **React plan.** One `SeniDewanScreen` with `tipe` switch:
   `TunggalReguDewanGrid` (14/12 jurus) and `GandaDewanGrid`; all numbers are
   projections of the last `data-pertandingan-seni`; `PublishScoreButton` emits
   `seni-pengumuman-skor`; `usePdfExport`. The payload key names must be read
   exactly (`nilaiSerangBela`, `nilaiKemantapan`, `nilaiPenghayatan`,
   `nilaiHukuman`, `kemantapan`, `daftarNilai`, `pengurangan`, `hukuman`).
7. **Print/PDF.** `.js-dewan-tanding__save-pdf` (same JS in all three
   `*-admin.js`, e.g. `tunggal-admin.js:99-104`) sets
   `printed_url = location.href + "?for_printed=1"`, submits
   `form[name=export-pdf-form]` to `POST /pertandingan/export-pdf`; server
   renders with Puppeteer and returns an inline PDF
   (`src/exports/pdf.ts:425-462`). `for_printed` hides the publish/PDF buttons.
8. **Checklist / quirks.** `skor_akhir.juriTeratas/juriTerendah` are **full
   juror copies** (payload duplication; audit 04 §6) — read only
   `nomorJuri`/totals; top=red + bottom=blue on the dewan (all three types) but
   top=blue + bottom=red on the display (see §4.3) — preserve or document the
   unification; regu's DOM-increment penalty bug must be replaced by derived
   counters (deliberate fix, visible only after repeated events); ganda's
   negative penalty string is display-only (JSON stores positive counters);
   tunggal dewan has no DIS rendering (audit 04 §3.7); regu dewan blanks the whole
   performance on any DIS; `daftar-nama-pesilat`/`kontingen` are filled from the
   payload for ganda but server-rendered for tunggal/regu — the React loader
   should always supply them from the payload.

### 4.3 `/seni/pool/:p/display` (tunggal / ganda / regu)

1. **URL / renderer.** Same handler, `seni.<tipe>.display`; module
   `{tipe}-display.js`; easytimer loaded by each template
   (`tunggal/display.edge:126`, `ganda:134`, `regu:128`).
2. **DOM/CSS.** Header logos + `{{tournament.nama}}` + `{{pertandingan.kategori.nama}}`
   (`tunggal/display.edge:8-28`); name `{{pertandingan.pesilat.nama}}` (`:34`);
   judge headers `.js-<tipe>-display__nomor-juri[data-juri]` (`:35-40`);
   - tunggal: `.js-tunggal-display__nilai-kebenaran|__nilai-kemantapan|__nilai-hukuman|__nilai-total[data-juri]`
     (`:44-74`), hidden `.js-tunggal-display__pengumuman` row with
     `.js-tunggal-display__pengumuman-juri[data-juri]` (`:75-82`).
   - ganda: `.js-ganda-display__nilai[data-nilai="teknik-serang-bela|kekompakan|penghayatan"][data-juri]`,
     `.js-ganda-display__nilai-hukuman`, `__nilai-total`, hidden
     `.js-ganda-display__pengumuman` / `-juri` (`ganda/display.edge:52-89`);
     name/`.kontingen` are filled from the payload (`ganda-display.js:22-23`).
   - regu: `.js-regu-display__nilai[data-tipe="kebenaran|kekompakan|hukuman|total"][data-juri]`,
     hidden `.js-regu-display__pengumuman` (`regu/display.edge:47-81`).
   - footer: type box (`TUNGGAL`/`GANDA`/`REGU`) with `.pool` and
     `.kontingen`, `.js-timer-clock` (font 100/110px), and
     `.js-<tipe>-display__tabel-total` with `.total-skor` (tunggal) or
     `.skor` (ganda/regu) (`tunggal:87-121`; `ganda:100-125`; `regu:94-119`).
   - The `*-display.edge` templates contain **only** the total table; the
     `.js-…__tabel-max` / `__tabel-min` tables the modules hide do not exist
     (grep: only `__tabel-total` in all three).
3. **Socket.** Handshake `type:'<tipe>'`, `name:'… Display'`, pid hidden
   (`tunggal-display.js:17`; `ganda-display.js:11`; `regu-display.js:16`);
   emits `get-data-pertandingan-seni` on `connect` (`tunggal:19-21`); listens
   `data-pertandingan-seni`, `timer-command`, global `refresh`.
4. **Client state.** `State.Display` (seni) `{dewanJuri:{}, countdown:0}`
   (`globals.js:201-204`). On payload:
   - tunggal: any judge `diskualifikasi` ⇒ write `"DIS"` into all four value
     cells for every judge and stop (`tunggal-display.js:28-39`); else per judge
     compute kebenaran/kemantapan/hukuman/total and write cells (`:88-103`). If
     `data.skor_akhir != null`, paint the total table and the top/bottom judge
     (top **blue**, bottom **red**), set the `.js-tunggal-display__pengumuman`
     row visible with `Tertinggi`/`Terendah`, and print `totalNilai` into
     `.total-skor` (`:105-139`).
   - ganda: per-judge DIS writes only that judge's cells; otherwise renders the
     three components, `getTotalNilaiHukuman` (string `"-"+sum` or 0) and total
     (`ganda-display.js:27-51`); publish paints top blue / bottom red and
     `.skor` (`:63-98`).
   - regu: like tunggal with `data-tipe` cells; any DIS blanks all judges
     (`regu-display.js:27-35`); publish paints top blue / bottom red, `.skor`
     (`:103-137`).
   Timer: count-**up** easytimer (`countdown:false`, `tunggal-display.js:145`);
   `stop` re-seeds from `data.countdown` (elapsed seconds),
   `reset` zeroes, `set` zeroes+sets (`:157-179`).
5. **jQuery/plugins.** underscore, CSS/inline styles, easytimer count-up.
6. **React plan.** `SeniDisplayScreen` with `tipe` prop, `useSeniMatchState`,
   `useTimer({mode:'seni-countup'})`, `useTimerRemote`. The publish reveal is
   pure derived state from `skor_akhir` (no hidden table state); top/bottom colour
   mapping must match the legacy module, not the dewan.
7. **Print/PDF.** None.
8. **Checklist / quirks.** DIS semantics differ by type (blank all vs per
   judge) — preserve; max/min tables are dead selectors (do not port); timer is
   count-up and `stop` carries elapsed seconds (audit 05 §6.5); ganda names come
   from `data.pesilat`, regu/tunggal from server render — loader should always
   provide them; the published score is a raw integer string (`skor_akhir`
   varchar legacy, now numeric — no rounding/averaging, audit 04 §5).

### 4.4 `/seni/pool/:p/juri` (tunggal / ganda / regu)

1. **URL / renderer.** Same handler, `seni.<tipe>.juri`; only the match id is
   needed (and `?nomor_juri` is rendered but unused; seni has no
   `request_params.nomor_juri` path in the JS — audit 04 §4.3).
2. **DOM/CSS.** Common: navbar `DigiSilat TGR | Tunggal` / `Digital Scoring TGR |
   Ganda|Regu` (`tunggal/juri.edge:9-27`; ganda `:9-27`; regu `:9-25`),
   `#modalAwal` (`tunggal:410-436`; ganda `:279-303`; regu uses
   `class="js-regu-juri__modal-awal"` on the modal at `regu:352-373`),
   `#modalDis`, `#konfirmDis`, `.btn-konfirm-dis`, `.js-*-juri__finish`.
   - tunggal: 14 jurus headers/cells
     `.js-tunggal-juri__display-jurus[data-jurus]` /
     `.js-tunggal-juri__skor-jurus[data-jurus]`
     (`tunggal:33-78`); `Nilai Kebenaran` `.js-tunggal-juri__nilai-kebenaran`,
     `Kemantapan` `.js-tunggal-juri__nilai-kemantapan`,
     `Hukuman` `.js-tunggal-juri__nilai-hukuman`,
     `Nilai Jumlah` `.js-tunggal-juri__nilai-total` (`:80-148`); penalty matrix
     `.js-tunggal-juri__display-hukuman[data-hukuman="keluar-garis|salah-pakaian|mengeluarkan-suara|senjata-lepas|faktor-waktu"]`
     (`:157-181`); keypad `.js-tunggal-juri__input[data-value]`,
     `.js-tunggal-juri__minus`, `.js-tunggal-juri__up-jurus`,
     `.js-tunggal-juri__input-kemantapan`, `.js-tunggal-juri__input-hukuman[data-hukuman][data-waktu]`,
     `.js-tunggal-juri__input-enter`, `__input-clear`, `__input-dis`,
     `__hapus-hukuman` (`:187-337`).
   - regu: 12 jurus `.js-regu-juri__display-jurus` / `__skor-jurus`
     (`regu:40-72`); `__nilai-kebenaran`, `__nilai-kekompakan`,
     `__nilai-hukuman`, `__nilai-total` (`:85-155`); penalty matrix
     `.js-regu-juri__hukuman[data-hukuman=…]` (`:160-184`);
     `.js-regu-juri__input[data-value]`, `__input-minus`, `__up-jurus`,
     `__set-kekompakan`, `__input-enter`, `__input-clear`,
     `__input-hukuman`, `__input-dis`, `__hapus-hukuman` (`:189-304`).
   - ganda: component header `.js-ganda-juri__display[data-tipe=teknik-serang-bela|kekompakan|penghayatan|hukuman|total]`
     and value `.js-ganda-juri__display-skor[data-tipe]` (`ganda:46-67`); penalty
     counters `.js-ganda-juri__nilai-hukuman[data-hukuman=…]` incl.
     `faktor-waktu` (`:92-105`); `.js-ganda-juri__set-state[data-state]`,
     `__input[data-value]`, `__input-enter`, `__input-clear`,
     `__input-hukuman`, `__hapus-hukuman`, `#vButtonDis` (`:117-212`).
3. **Socket.** Handshake `type:'<tipe>'`, `name:'… Juri'`, pid hidden
   (`tunggal-juri.js:14`; `ganda-juri.js:78`; `regu-juri.js:12`); room
   `<tipe>-<pid>`. All three emit `get-data-pertandingan-seni` at module load
   (before a judge number exists) and again on Connect
   (`tunggal-juri.js:16,27`; `ganda-juri.js:79,155`; `regu-juri.js:14,27`).
   Type-specific emits:
   - tunggal: `input-skor-pengurangan {pertandinganId, nomorJuri,
     nilai:{nomorJurus, nilai:-1}}` (`:231-237`);
     `input-skor-hukuman {…, hukuman:{kategori, nilai:-5|-10}}` (`:267-271`);
     `input-skor-kemantapan {…, nilai}` (`:313-317`);
     `set-diskualifikasi {…, nomorJuri}` (`:327-330`);
     `hapus-skor-hukuman {…, nomorJuri}` (`:337-340`).
   - regu: same, but `nilai.nomorJurus` is a **string**
     (`regu-juri.js:312-317`), `input-skor-kemantapan` field `nilai` (`:321-325`),
     and dead `detilkoneksijuri` (`:23`).
   - ganda: `input-skor-ganda {pertandinganId, nomorJuri, nilai,
     kategoriNilai}` (`:221-227`), `input-skor-hukuman-ganda {…, kategori}`
     (`:229-234`), `hapus-skor-hukuman-ganda {…, nomorJuri}` (`:214-217`),
     `set-diskualifikasi` (`:236-239`).
   Listen: `data-pertandingan-seni` (its own `dewanJuri[nomorJuri]` only;
   missing ⇒ no-op) in all three (`tunggal:30-41`; `ganda:81-91`;
   `regu:30-41`).
4. **Client state — tunggal.** Shadow `JuriTunggal` (base values
   `[7,6,5,7,6,8,11,7,6,12,6,5,5,9]`, `pengurangan[]`, `hukuman[]`,
   `kemantapan`) exists only to guard input; the authoritative render comes from
   the payload on every event. `currentJurus` starts 1, highlight red,
   `up-jurus` wraps 14→1 (`tunggal-juri.js:186-230`); minus emits −1 for the
   current jurus; the server additionally refuses if `base+pengurangan < 1`
   (`seni-live.ts:322-330`). Penalty rules: `salah-pakaian` once, a `w-*`
   penalty once (`stateWaktu`), every other category unlimited; `NilaiHukuman`
   maps `w-10→-10`, everything else −5 (`tunggal-juri.js:139-143,239-272`).
   Kemantapan is a two-digit digit-pad mode: `N. KEMANTAPAN` highlights the
   cells, digits concatenate while `length < 2`, `ENT` emits the parsed integer,
   `CLR` resets (`:282-319`). DIS opens `#konfirmDis`, on confirm emits and opens
   `#modalDis` (`:321-332`). `HAPUS HUKUMAN` clears local list + emits
   `hapus-skor-hukuman` (`:334-341`). `FINISH` has **no handler** on tunggal
   (`tunggal/juri.edge:320-322`; audit 04 §3.6).
5. **Client state — regu.** The view renders 12 jurus and the server payload
   carries the regu list `[9,9,10,9,7,8,9,11,9,4,8,7]` (audit 04 §3.1), but the
   legacy client shadow `nilaiReguTemplate` still carries the **14** tunggal
   values `[7,6,5,7,6,8,11,7,6,12,6,5,5,9]` and is overwritten by the payload
   (`regu-juri.js:123-132`);
   `currentJurus` wraps 12→1 and highlights green (`regu-juri.js:188-219`);
   `-` emits `input-skor-pengurangan`; penalty rules like tunggal
   (`:223-258`); kekompakan mode: **no two-digit cap** (unlike tunggal) and
   `ENT` emits `input-skor-kemantapan` (`:259-286`); DIS: `#konfirmDis` →
   emit → `#modalDis` (`:287-295`); `HAPUS HUKUMAN` clears + emits
   (`:296-304`); `SELESAI` reloads (`:305-310`). Connect uses the misnamed selector
   `$(".jd-regu-juri__select-nomor-juri")` (`regu-juri.js:22`) against the equally
   misnamed template class `jd-regu-juri__select-nomor-juri`
   (`regu/juri.edge:361`) — so the current pair matches and the audit's
   `parseInt(undefined)` claim (audit 05 §6.5) does not reproduce; the intended
   name was `js-regu-juri__select-nomor-juri`. Use the correct class in React.
   It also emits the dead `detilkoneksijuri` (`:23`).
6. **Client state — ganda.** `GandaState` strings
   `teknik-serang-bela|kekompakan|penghayatan|no-state`
   (`ganda-juri.js:5-15`); `tempScore` map; component selection via
   `set-state` buttons (highlighted); digits append to `tempScore[currentState]`;
   `ENT` `parseInt(tempScore)` (empty ⇒ `NaN`; the server rejects non-finite),
   assigns the shadow component, prints total, emits `input-skor-ganda`
   (`:177-198`). Penalties: every click increments the client counter and
   emits `input-skor-hukuman-ganda`; `w-5/w-10` only set the `faktor-waktu`
   label on the **first** time penalty and later ones write the counter into the
   category cell (which does not exist for w-5/w-10 on this page) — the payload
   still counts them (`:164-175`; audit 04 §3.3). `HAPUS HUKUMAN` zeroes display
   and emits `hapus-skor-hukuman-ganda` (`:210-218`). DIS via `#vButtonDis` →
   `#konfirmDis` → emit → `#modalDis` (`:200-208`). `SELESAI` is an inline
   `window.location.reload(true)` (`ganda/juri.edge:34`).
7. **Client state — publish.** Juri pages never publish; they only react to
   `skor_akhir` indirectly (they ignore it). The dewan page is the publisher
   (§4.2). Print/PDF: none on juri pages.
8. **Checklist / quirks.** Preserve the default selection state: before a judge
   number is chosen the payload handler bails (`dewanJuri[null]`); after Connect
   the full payload re-renders. Tunggal/regu use a shadow model to block illegal
   input **on the client only** — the server now validates too
   (`seni-live.ts:306-392`), so the React pad should keep the same local guards
   (salah-pakaian once, one time penalty) for identical UX. `nilai` for time
   penalties must stay −5 (w-5) / −10 (w-10); the server derives it from the
   category anyway (`seni-live.ts:373`). DIS is irreversible (audit 04 B16);
   the payload sets per-juri `diskualifikasi: true` and the juri page reopens
   `#modalDis` on any later payload (all three modules). `nomor_juri` is per
   page, not persisted; `refresh` loses it. `kemantapan` UI allows 2 digits on
   tunggal but unlimited on regu — decide one behaviour (recommend 2 digits to
   match the "50–60" label). `ganda` has a local typo `niaiKemantapan`
   (`ganda-juri.js:34,51,193`) that never touches the wire.

### 4.5 `/seni/pool/:p/timer` (tunggal / ganda / regu)

1. **URL / renderer.** `seni.<tipe>.timer` (`tunggal/timer.edge`,
   `ganda/timer.edge`, `regu/timer.edge` are byte-identical except the title and
   module script, lines `5-7,13-15,30-31`). Locals: `pertandingan` only via the
   layout hidden input (the template never reads other locals).
2. **DOM/CSS.** `Kontrol Dan Timer <Tipe>` header (`:6`), a top
   `.js-timer-reset` (`:10`), `.js-timer-clock` with `display:none`
   (`:17`), `.js-timer-start` and `.js-timer-stop` (`:21-24`). There is **no**
   `input[name=waktu-timer]`, `.js-timer-set` or `.js-timer-add` in the seni
   timer view.
3. **Socket.** Handshake `type:'<tipe>'`, `name:'… Timer'`, pid hidden
   (`tunggal-timer.js:6`); room `<tipe>-<pid>`. Emits only `timer-command`:
   `{countdown, command:'set'}` (`:38`), `{command:'start'}` (`:42`),
   `{command:'stop', countdown: state.countdown}` (`:46`),
   `{command:'reset'}` (`:58`), `{countdown, command:'set'}` (`:70`). Listens
   **nothing** (the page still receives `timer-command` from its own room, but
   the module registers no handler).
4. **Client state.** `State.Timer` (seni) `{countdown:0}` (`globals.js:208-210`);
   easytimer `{precision:"secondTenths", countdown:false}` → count **up**
   (`tunggal-timer.js:17`); `secondTenthsUpdated` stores elapsed seconds and
   writes `mm:ss` (`:18-21`). START/PAUSE work; RESET asks `$.confirm`
   ("Konfirmasi Reset", "Yakin Ingin Mereset Waktu ?") and only then zeroes,
   stops, restarts and emits (`:48-63`). SET/presets are dead bindings because
   the controls do not exist in this view.
5. **jQuery/plugins.** easytimer, jquery-confirm (`$.confirm`; this is the only
   `$.confirm` usage on live screens), jQuery `.val()` for the absent input.
6. **React plan.** `SeniTimerScreen` + `useTimer({mode:'seni-countup'})` +
   `ConfirmDialog` for reset. The clock is hidden in the legacy markup; either
   keep it hidden (parity) or deliberately show it and document the decision.
   Emit `stop` with elapsed seconds, unlike tanding.
7. **Print/PDF.** None.
8. **Checklist / quirks.** `timer-command` is a pure relay and nothing is
   persisted (`contract.ts:286-302`; audit 05 §6.5): a late-joining display
   sees 00:00 until the next command; reconnection loses the clock. Preserve the
   payload shapes exactly (seni `stop` carries `countdown`, tanding `stop` does
   not) because the displays branch on them. The reset confirm is a UI-only
   guard; the React dialog must not change the emitted payload.

### 4.6 `/pertandingan/lihat-jadwal/pool/:p` — read-only schedule (supporting screen)

1. **URL / renderer.** `JadwalSeniController.lihatJadwal`
   (`src/http/handlers/seni.ts:132-139`; route `manifest.ts:81`) → `seni.jadwal`
   (`resources/views/seni/jadwal.edge`) with `nomor_pool`,
   `pertandinganList` (already mapped strings: `kategori`, `pesilat`,
   `kontingen`, `nomor_penampil`). Also reachable as the print preview of the
   DOCX routes; `seni/jadwal.edge` is used both by `lihatJadwal` and (as a
   template target) listed in the migration inventory.
2. **DOM/CSS.** `.container#container`, `.printed-container-15` with white
   background (`jadwal.edge:3-4`), `Pool {{nomor_pool}}`, one
   `table.table-bordered` with `Kategori | Nama | Kontingen | Nomor Penampil` and
   `.f-13` rows (`:5-26`). No `module_js`.
3. **Socket.** None: `layouts/pertandingan` loads the libraries but no module
   creates a socket (`jadwal.edge:31-32` empty `module_js`).
4. **Client state.** None (server-rendered strings; ordering is
   `kategori_id` then string `nomor_penampil`, audit 04 §2.4).
5. **jQuery/plugins.** None on this view (no DataTables, no live JS).
6. **React plan.** This is a `pages-jadwal`/print page, not a live screen; if
   owned by React it only needs a loader + static table and no socket. Keep the
   legacy server GET or port to a static React print route with the same markup.
7. **Print/PDF.** The real print actions are server DOCX:
   `/pertandingan/cetak-jadwal/pool/:nomor_pool` (`seni.ts:113-130`) and
   `/pertandingan/cetak-jadwal/all-pool` (`seni.ts:141-157`); keep them
   server-side (`docs/REACT_FULL_MIGRATION.md:97-101`).
8. **Checklist / quirks.** `nomor_pool` is a string; a pool with no rows renders
   an empty table; the DOCX single-pool template puts the table inside `{#pool}`
   so the header-only render is a deliberate legacy quirk (`seni.ts:120-125`);
   print sorting is lexicographic on `nomor_penampil` (audit 04 B8).

### 4.7 Seni state machine & publish (consolidated)

- **Templates.** Tunggal base jurus values
  `[7,6,5,7,6,8,11,7,6,12,6,5,5,9]` (14, sum 100); regu
  `[9,9,10,9,7,8,9,11,9,4,8,7]` (12, sum 100); ganda has the three components and
  seven zero penalty counters. Source: `src/domain/payloads/seni.ts`
  (`daftarNilaiTunggal`/`daftarNilaiRegu`, `GANDA_HUKUMAN_KEYS`), mirrored from
  audit 04 §3.1.
- **Tunggal/regu arithmetic.** `nilaiJurus = base + Σpengurangan(−1)`;
  `nilaiKebenaran = Σ nilaiJurus`; `nilaiHukuman = Σ hukuman (−5 / −10)`;
  `totalJuri = nilaiKebenaran + nilaiHukuman + kemantapan`
  (`seni-live.ts:8-19`; audit 04 §3.2).
- **Ganda arithmetic.** `totalJuri = nilaiSerangBela + nilaiKemantapan +
  nilaiPenghayatan − Σ(counter × (w-10 ? 10 : 5))` (audit 04 §3.3;
  mapping `teknik-serang-bela→serang_bela`, `kekompakan→kemantapan`,
  `penghayatan→penghayatan`, `seni-live.ts:107-111`).
- **Aggregate.** Drop the **single** highest and the **single** lowest juror
  total; publish the sum of the other three. Ties: lowest-numbered juror wins for
  both max and min; only one of each is dropped; no average/rounding
  (audit 04 §3.5; `hitungSkorSeni` in `src/domain/payloads/seni.ts`). Regression
  fixtures: tunggal `456`, ganda `216` (audit 04 §3.5/§9.6).
- **Defaults.** Legacy blank card publishes `300` (tunggal/regu: 5×100 → 3×100)
  or `0` (ganda) with no completeness check (audit 04 §3.5). The rewrite refuses
  publish unless all five jurors are present (`seni-live.ts:507-509`); the UI
  never reaches that state because it always initialises five jurors.
- **Publish.** Dewan emits `seni-pengumuman-skor {pertandinganId}`
  (`globals.js:214-219`). The rewrite picks the formula from the **DB category**
  (`seni-live.ts:511-520`), stores the scalar + full `skor_akhir` detail, stamps
  `tanggal_pertandingan`, and marks the match `SELESAI`
  (`seni-live.ts:522-528`); pages keep resolving via the published fallback
  (`jadwal-seni.ts:362-383`). Repeated publish is idempotent in total, moves the
  timestamp. Score edits after publish do **not** refresh `skor_akhir` until the
  next publish (audit 04 B18) — preserve or document.
- **Diskualifikasi.** One juri flag marks the performance on the frozen screens:
  tunggal/regu displays blank all columns; ganda display/dewan only the
  disqualified juror; regu dewan blanks all. It is irreversible and is **not**
  excluded from the published score (audit 04 §3.7, B16). The rewrite surfaces
  ganda DIS in the payload too (`seni-live.ts:182-211`).
- **Payload `skor_akhir`.** `{juriTeratas, juriTerendah, totalNilai,
  nilaiTeratas, nilaiTerendah}` where the two juror keys are **full juror
  copies** (`contract.ts:201-207`, `:244-254`; audit 04 §6). Screens read only
  `nomorJuri` and recompute totals from the embedded object; React should keep
  that recomputation identical.

---

## 5. jQuery/plugin usage to replace

| Asset / idiom | Where it is load-bearing | React replacement |
|---|---|---|
| jQuery DOM (`$`, `.text`, `.css`, `.addClass`, `.removeAttr("hidden")`, `.hide`) | all 20 modules; exact class/attr writes documented per screen | JSX + state; keep the same class names and `hidden` attribute |
| jQuery `.data()` coercion | `data-poin` → number, `data-time`/`data-angka` → number, `data-waktu` → boolean `true`, `data-status`/`data-id` strings (`tanding-juri.js:73-76`; `tanding-timer.js:28,90`; `tanding-juri.js:76`; `digisilat-admin.js:592-596`) | parse explicitly from `data-*`; do not rely on implicit coercion; JSON payload must keep `nilai` numeric and `nilaiString` string/number |
| underscore (`_.filter/each/keys/values/find`) | `globals.js`, every module, display vote counting, `digisilat-admin.js` | plain `Array`/`Object` helpers, or a small `collections.ts` |
| easytimer 4.3.1 | tanding timer/display (count-down), seni timer/display (count-up) | `useTimer` with `setInterval` ~100 ms + `performance.now` drift correction; format `mm:ss` exactly as `toString().substring(3)` |
| Bootstrap modal (`$('#modalJuri').modal(...)`, `data-dismiss`) | tanding juri modal, juri-number modals (seni), DIS/konfirmasi modals | `Modal` component with the same `modal fade pg-show-modal` classes |
| jquery-confirm `$.confirm` | seni timers only (`tunggal-timer.js:49`, `ganda-timer.js:49`, `regu-timer.js:49`) | `ConfirmDialog` ("Konfirmasi Reset" / "Yakin Ingin Mereset Waktu ?") |
| vex / bootbox / sweetalert | admin and jadwal pages via `digisilat-admin.js`; the live screens use Bootstrap modals, not vex | shared `ConfirmDialog`/`Modal`; not needed on live screens except the announcement modal |
| Mustache (`#menangAngkaTemplate`, `#juriSeriTemplate`, `#template-…`) | announcement modal (`digisilat-admin.js:744-766`); peserta massal (out of scope) | JSX components fed by `get-nilai` |
| html2canvas | only `utils.simpanGambar()` (`common/utils.js:17-33`), which **no live module calls** (grep: 0 call sites) | do not port; server PDF already exists |
| jsPDF (`jspdf.min.js`) | bundled (`public/pertandingan/jspdf.min.js`) but **unreferenced** (grep: 0 hits) | delete |
| odometer | loaded by `layouts/gelanggang`/`layout` and its theme CSS; **unused on live screens** (audit 05 §6) | delete from live layout |
| DataTables | the two admin pages' `.datatables-pertandingan` tables (`digisilat-admin.js:31-40`) | shared `DataTable` (RDT) |
| select2 | admin pages only (`digisilat-admin.js:12`) | native `<select>` |
| `jquery.serializeObject` | tanding juri modal (`tanding-juri.js:63`) | controlled form state |
| glow-css CDN (`tanding/display.edge:4-7`) | `glow-img-danger`/`glow-img-primary` winner animation | vendor the CSS or reimplement the two classes |
| dayjs (`common/utils.js:3`, `pertandingan.edge:62-63`) | `getCurrentDateTime`/`getFormattedDateTime` helpers; not used by the live modules except the layout | not needed on live screens |
| `window.location.reload()` | `refresh` handler (`globals.js:129-131`), operator start/stop (`digisilat-admin.js:611,635`), juri finish, seni SELESAI | router refetch/remount; hard reload acceptable for parity |

**Visibility/fullscreen**: there is **no** Fullscreen API or Page Visibility usage
anywhere in the live layer. "Hidden" is always CSS/`hidden`/`display:none` (e.g.
the timer clock `tanding/timer.edge:12`, seni timer `*/timer.edge:17`); the
React port should keep the same initial visibility, not add fullscreen controls.

---

## 6. Print / PDF actions and endpoints

| Action | Trigger | Endpoint | Contract |
|---|---|---|---|
| Dewan "Export to PDF" (tanding + all three seni) | `.js-dewan-tanding__save-pdf` (`tanding-admin.js:104-109`; `tunggal-admin.js:99-104`; `ganda-admin.js:91-96`; `regu-admin.js:120-125`) | `POST /pertandingan/export-pdf` (`src/routes/manifest.ts:90`; `src/http/handlers/tanding.ts:223-240`) | Sets `printed_url = location.href + "?for_printed=1"`, submits hidden `form[name=export-pdf-form]` with `_csrf`; server resolves the value as a same-origin URL (SSRF guard, `tanding.ts:72-110`), renders with Chromium `1645×868`, `networkidle2`, landscape Letter, scale 0.6 (`src/exports/pdf.ts:425-462`), returns `application/octet-stream` with **no** `Content-Disposition` (browser displays inline) |
| Print mode | `?for_printed=1` | same page | Hides the action row/form (`tanding/dewan.edge:380-391`; `seni/*/dewan.edge:301/271/329`). React must render the sheet without action buttons and be fully painted by `networkidle2` |
| Tanding winner announcement | `Pengumuman Pemenang` buttons (`tanding/admin.edge:102`; `tanding/dewan.edge:383`) open `#modalPengumumanPemenang` | `POST /tanding/pengumuman-pemenang-baru` (`manifest.ts:89`; `tanding.ts:196-211`) | Form fields above; 302 to `url` (same-origin guard) |
| Tanding winner announcement (JSON, effectively unused) | `data-url` on the same buttons | `POST /tanding/pengumuman-pemenang` (`manifest.ts:88`; `tanding.ts:179-190`) | JSON `{success:true}`; `sudut`/`alasan`/`skor_*` |
| Seri judge list for Menang Angka | `alasan_kemenangan === "Menang Angka"` change handler (`digisilat-admin.js:744-766`) | `GET /pertandingan/get-nilai?pertandingan_id=` (`manifest.ts:73`) | `{juri_seri:[{nomor_juri,nilai_merah,nilai_biru,hukuman_merah,hukuman_biru}]}` |
| Seni schedule DOCX | jadwal pages | `GET /pertandingan/cetak-jadwal/pool/:nomor_pool`, `/cetak-jadwal/all-pool` (`manifest.ts:80,82`) | server DOCX, no page render |
| Tanding schedule DOCX | jadwal pages | `GET /pertandingan/cetak-jadwal-tanding/all`, `/cetak-jadwal-gelanggang` (`manifest.ts:83-84`) | server DOCX |
| Read-only seni schedule page | link from jadwal | `GET /pertandingan/lihat-jadwal/pool/:nomor_pool` (`manifest.ts:81`; `seni.ts:132-139`) | `seni.jadwal` Edge page → React print page |

There is **no** client-side PDF/screenshot path on the live screens: html2canvas
is unused and jsPDF is unreferenced. "Print" always means either the server
`export-pdf` (dewan sheet) or a server DOCX (schedules).

---

## 7. Porting checklist per screen

Legend: loader = `/api/v2` data; socket = events in §1.3/§3/§4.

### 7.1 Tanding admin (`/tanding/gelanggang/:n`)
- [ ] loader `tanding/gelanggang/:n`; render `DataTable` with the 4 columns + action column.
- [ ] `StartStopButton` posts `id`, `nomor_gelanggang`, optional `status`; Hentikan = `BELUM_DIMULAI`.
- [ ] keep `data-aktif` semantics: emit `refresh-pertandingan(oldActiveId)` after success, then refresh the loader.
- [ ] announcement modal shared with dewan; `window.sudut`/`alasanKemenangan` moved to constants.
- [ ] no socket data listener, no `refresh` listener; do not join a data room dependency.
- [ ] preserve `/tanding/gelanggang/:n/:halaman` links opening in a new tab (`target="_blank"`).

### 7.2 Tanding dewan
- [ ] loader `tanding/:n/dewan` + last payload; match meta/winner/date from payload.
- [ ] port the full printed sheet markup (`.printed-container-15`, `.tanding-admin` tables, signature block).
- [ ] render all five judges × three rounds × `nilai|jatuhan|minus|total` and the totals table.
- [ ] winner block only for `MERAH/BIRU`; guard `null`/`{isBye}` participants.
- [ ] `PengumumanPemenangModal` + `get-nilai` seri rendering.
- [ ] `ExportPdfButton` posts `printed_url` via hidden form; hide actions when `for_printed`.
- [ ] socket: emit `get-data-pertandingan` on connect/mount; keep `pengumuman-pemenang` dead (don't add a listener dependency).

### 7.3 Tanding display
- [ ] loader + `useMatchState`; big score = per-judge vote counts, overwritten by `skor_*` after a winner.
- [ ] round highlight from `kontrol-ronde` (bare number) and `data.ronde`.
- [ ] winner decoration: name suffix, loser `dimgrey`, `glow-img-*`, `sisi-merah/biru/total`, `hasil_seri`.
- [ ] count-down clock via `useTimer`/`useTimerRemote`; `mm:ss`; tanding `stop` without countdown.
- [ ] vendor glow-css (no unpkg dependency).
- [ ] fix the `"-"` sentinel branch (only `MERAH/BIRU` are winners).

### 7.4 Tanding juri
- [ ] loader gives match meta; `useJuriSlot` modal (support `?nomor_juri`), round state.
- [ ] emit `get-data-pertandingan` after slot selection and on reconnect.
- [ ] keypad payloads: `{sudut, ronde, indikator:'+'|'-', nilai, nilaiString}` with the exact point/combo values.
- [ ] `hapus-skor` uses the current local round and side.
- [ ] render only own judge slice; no optimistic updates.
- [ ] `FINISH` = reload/refetch; no extra emits.

### 7.5 Tanding timer
- [ ] round counter + `−1/+1` clamp 1..3 + emit `kontrol-ronde`.
- [ ] clock/controls: set/presets/start/pause/reset; emit the exact tanding `timer-command` shapes.
- [ ] decide whether to keep the clock hidden (legacy) or show it.
- [ ] no `timer-command` listener, no data fetch beyond the initial `data-pertandingan` for the round.
- [ ] drop dead `pengumuman-pemenang` handler.

### 7.6 Seni admin
- [ ] loader `seni/pool/:p`; `DataTable` with 7 columns and the start/stop cell.
- [ ] `StartStopButton` posts `id`, `nomor_pool`, optional `status`; emit refresh of old active id.
- [ ] halaman links per role; keep `skor_akhir`/`-` rendering.
- [ ] no socket data listener.

### 7.7 Seni dewan (×3)
- [ ] loader `seni/pool/:p/dewan` gives `tipe` + payload; render the type-specific sheet.
- [ ] tunggal: 14 jurus grid + hukuman + kemantapan + totals + `total-nilai`.
- [ ] ganda: three components + 7 penalty counters + negative penalty string + `#total-nilai`.
- [ ] regu: 12 jurus + bare-class penalty matrix + kekompakan + totals; fix the DOM-increment counter bug.
- [ ] publish button emits `seni-pengumuman-skor {pertandinganId}` (handshake pid); on payload `skor_akhir`, mark top red / bottom blue and print the date/total.
- [ ] `ExportPdfButton` + `for_printed` hiding; announcement not applicable.
- [ ] DIS: tunggal none, ganda per judge, regu whole sheet — match each module.

### 7.8 Seni display (×3)
- [ ] loader + `useSeniMatchState` + `useTimer({mode:'seni-countup'})`.
- [ ] type-specific value cells and publish reveal (`.js-*-display__pengumuman` unhide; `.total-skor` for tunggal, `.skor` for ganda/regu).
- [ ] top **blue** / bottom **red** (as the display modules do).
- [ ] DIS semantics per type; do not port `tabel-max/min` selectors.
- [ ] `timer-command`: count-up, `stop` re-seeds from `countdown`, `reset` zeroes+stops, `set` sets+stops.

### 7.9 Seni juri (×3)
- [ ] `useJuriSlot` modal (no query param legacy; optional support), then emit `get-data-pertandingan-seni`.
- [ ] tunggal: 14 jurus, wrap 14→1, minus, 2-digit kemantapan, penalties, HAPUS, DIS.
- [ ] regu: 12 jurus, wrap 12→1, `input-minus`, kekompakan (pick 2-digit rule), penalties, HAPUS, DIS, SELESAI reload.
- [ ] ganda: state buttons, digit buffers, ENTER parse-int, 7 penalty counters, HAPUS, DIS.
- [ ] exact emits per §4.4 item 3; keep payload types (`nomorJurus` number for tunggal, string for regu).
- [ ] do not send dead `detilkoneksijuri`; keep `koneksi-juri` out.
- [ ] keep DIS irreversible and re-open the DIS modal on later payloads.

### 7.10 Seni timer (×3)
- [ ] count-up clock + START/PAUSE; reset with `ConfirmDialog`.
- [ ] SENI `stop` carries `countdown: elapsedSeconds`; `start`/`reset` carry no countdown; `set` carries countdown.
- [ ] no socket listeners; hide or show the clock deliberately.
- [ ] no `input`/presets (they never existed in this view).

### 7.11 `/pertandingan/lihat-jadwal/pool/:p` (print/schedule)
- [ ] keep the legacy server GET or a static React page with identical markup.
- [ ] no socket, no DataTables; keep the string ordering and `nomor_pool` title.
- [ ] keep DOCX routes server-side.

---

## 8. Legacy quirks — preserve or deliberately fix

Citations are audit sections; line refs are the frozen source.

| # | Quirk | Evidence | Decision |
|---|---|---|---|
| Q1 | `pemenang` defaults to the truthy sentinel `"-"`; display enters the winner branch anyway | `contract.ts:213-219`; `tanding-display.js:134`; audit 03 §7 | **Fix** the render branch (`MERAH/BIRU` only); keep the payload string |
| Q2 | `skor_merah/skor_biru` omitted when falsy (0) | `contract.ts:229-233`; audit 03 §8.3.7 | **Preserve** payload; display fallback `0` |
| Q3 | `merah`/`biru` may be `null`/`{isBye:true}`; dewan/display crash on `.nama` | audit 03 §7 traps; `tanding-admin.js:75-78`; `tanding-display.js:29-33` | **Fix** with guards; render `BYE`/`-` |
| Q4 | Vote counts (`poinMerah/poinBiru`) are overwritten by DB `skor_*` once a winner exists | `tanding-display.js:43-46,134-138`; audit 05 §6.4 | Preserve for parity; document |
| Q5 | `hasil_seri` highlight only on display, never read server-side | `tanding-display.js:90-98`; audit 03 §4.5 | Preserve |
| Q6 | `hapus-skor` removes the last matching `(juri, ronde, sudut)`; no entry ids | `tanding-live.ts:360-386`; audit 03 §8.3.10 | Preserve (explicit undo is a later decision) |
| Q7 | Scoring round is independent of the bracket round and clamped 1..3 | `tanding-live.ts:175-181,393-407`; audit 03 §1.2 | Preserve |
| Q8 | `.js-tanding-display-table-pengumuman`, `.js-tanding-display-kelas`, `.js-pemenang__point` are dead selectors | `tanding-display.js:28-29`; `tanding-admin.js:57` | Drop |
| Q9 | Clock is hidden on timer pages; tanding count-down vs seni count-up; seni `stop` carries elapsed | `tanding/timer.edge:12`; `seni/*/timer.edge:17`; audit 05 §6.5 | Preserve timer semantics; decide clock visibility once |
| Q10 | `refresh` is a full page reload; it re-resolves the arena's running match | `globals.js:129-131`; audit 05 §3.2 | Preserve behaviour (refetch/remount is acceptable); fix substring fan-out (server already exact, `handlers.ts:284-294`) |
| Q11 | Juri selection is lost on `refresh` reload | audit 05 §3.2 | Fix: persist `useJuriSlot` (sessionStorage) — deliberate small UX fix |
| Q12 | Admin/jadwal pages create a socket in a room named after the first start button and never listen | `digisilat-admin.js:442-458`; audit 05 §1.3 | Preserve only the `refresh-pertandingan` emission |
| Q13 | `pengumuman-pemenang` is dead (timer emits it on a missing button; dewan listens) | `tanding-timer.js:33-36`; `tanding-admin.js:52-58`; audit 05 §2 | Drop both |
| Q14 | `koneksi-juri`, `detilkoneksijuri`, `koneksi`, `pengumuman`, `refresh*` have no server handler | `contract.ts:482-493`; audit 05 §2 | Drop |
| Q15 | Announcement stores real points for Menang Angka, a `1/0` flag for every other reason; reason casing differs per endpoint | `tanding-live.ts:597-639`; audit 03 §4.5/§8.3.6 | Preserve the payload/DB split; canonical enum already added |
| Q16 | Hidden `url` in the announcement form is empty | `tanding/dewan.edge:404`; audit 03 §8.4.10 | Fix server-side fallback `/` (done); React passes an explicit path |
| Q17 | Announcement does not set `SELESAI` (so the dewan page keeps resolving) | `tanding-live.ts:59-64`; audit 03 §8.3.1 | Preserve |
| Q18 | Seni publish is chosen from handshake `query.type` in legacy | `globals.js:214-219`; audit 04 §3.6/B17 | Server fix (DB category, `seni-live.ts:511-520`); client payload unchanged |
| Q19 | Seni publish leaves `BERJALAN` in legacy; rewrite sets `SELESAI` but pages still resolve the published fallback | `seni-live.ts:41-43,522-528`; `jadwal-seni.ts:354-383`; audit 04 B17/B22 | Preserve the fix + fallback |
| Q20 | DIS is JSON-only, irreversible, not excluded from the score; display semantics differ by type | `seni-live.ts:394-413`; audit 04 §3.7/B16 | Preserve semantics; add explicit "DIS" status only in a later product decision |
| Q21 | Seni aggregate = drop one max + one min, ties keep lowest number, no average/rounding | `seni-live.ts:16-23`; audit 04 §3.5/B10 | Preserve; fixtures 456/216 |
| Q22 | Blank card publishes 300 (tunggal/regu) / 0 (ganda) | audit 04 §3.5 | Rewrite requires five jurors; UI initialises them; no visible change |
| Q23 | Ganda penalties are positive counters but rendered negative; every non-`w-10` key costs 5 | `ganda-admin.js:48-67`; audit 04 §3.3 | Preserve display; server derives the value |
| Q24 | Ganda second time penalty is not blocked; tunggal/regu client blocks one time penalty and one `salah-pakaian` | `ganda-juri.js:164-175` vs `tunggal-juri.js:244-255`; audit 04 §3.3 | Preserve per-type UX; server validates categories only |
| Q25 | Regu dewan increments penalty counters from the current DOM text, so repeated payloads inflate | `regu-admin.js:33-43`; audit 04 §3.3 | **Fix**: derive counters from the payload |
| Q26 | Regu dewan hukuman cells use bare classes (`.keluar-garis`) while all other screens use `js-` prefixes | `regu/dewan.edge:187-229` | Keep classes for CSS/markup parity; internal hooks can change |
| Q27 | Tunggal dewan has no DIS handling; regu dewan blanks all; ganda dewan marks one | `tunggal-admin.js` (no DIS); `ganda-admin.js:22-24`; `regu-admin.js:18-26`; audit 04 §3.7 | Preserve |
| Q28 | Display top=blue/bottom=red; dewan top=red/bottom=blue | `tunggal-display.js:120-136` vs `tunggal-admin.js:36-37`, `ganda-admin.js:82-83`, `regu-admin.js:57-58` | Preserve (or unify with an explicit decision; changes colours) |
| Q29 | `*-display.js` hides `.tabel-max/.tabel-min` that the templates don't render; only `tabel-total` exists | `tunggal-display.js:4-12`; grep `display.edge` | Drop dead code; publish reveals total only |
| Q30 | Regu dewan counts penalties by parsing DOM text; regu/tunggal/ ganda names: ganda from payload, others server-rendered | `ganda-admin.js:17-18`; `ganda/display.edge` empty name cells | Loader always supplies names |
| Q31 | Seni juri connect selector typo (`jd-regu-juri__select-nomor-juri`) | `regu/juri.edge:361`; `regu-juri.js:22`; audit 05 §6.5 | Fix class in React |
| Q32 | `?nomor_juri` supported by tanding template but admin links don't add it | `tanding/juri.edge:6-8`; audit 05 §1.3 | Optional fix; use in React |
| Q33 | Tunggal `FINISH` has no handler; ganda/regu reload | `tunggal/juri.edge:320-322`; `ganda/juri.edge:34`; `regu-juri.js:305-310`; audit 04 §3.6 | Preserve reload semantics; no server call |
| Q34 | Timer pages don't listen to `timer-command`; late joiners start at 00:00; no server clock | `contract.ts:286-302`; audit 05 §4.2/§6.3 | Preserve (server clock is a product decision) |
| Q35 | `timer-command` shape differs: tanding `stop` no countdown; seni `stop` with elapsed | `tanding-timer.js:81`; `tunggal-timer.js:46`; audit 05 §6.5 | Preserve exactly |
| Q36 | html2canvas/jsPDF/odometer are dead weight on live screens | `common/utils.js:17-33` (no callers); `public/pertandingan/jspdf.min.js` unreferenced; audit 05 §6 | Delete from the live bundle |
| Q37 | `glow-css` comes from unpkg; offline arena loses the winner glow | `tanding/display.edge:4-7`; audit 05 §6 | Vendor or reimplement |
| Q38 | `/pertandingan/dist/css/custom.css` is linked but absent in this tree | `layouts/pertandingan.edge:16`; `ls public/pertandingan` | Stop linking or add a placeholder |
| Q39 | `helpers.js` is 0 bytes; `socketEvent.js` exports only a dead `KONEKSI`; `model.js` constructors are unreferenced | `public/pertandingan/helpers.js`; `common/socketEvent.js:1-14`; `common/model.js`; audit 05 §6 | Delete |
| Q40 | `setup.js`, `{type}-kontrol.js` are orphaned and speak to a nonexistent server API | audit 05 §0/§2 | Delete |
| Q41 | The `seni-<id>` admin room never receives score broadcasts; only refresh fan-out uses it | audit 05 §1.3/§3.2; `contract.ts:41-48` | Keep the fan-out all-types behaviour |
| Q42 | `refresh-pertandingan` payload is a bare id; jadwal pages have no `data-aktif` so they never emit | `digisilat-admin.js:609,633`; audit 05 §2 | Preserve; React emits only when an old active id exists |
| Q43 | Score broadcasts are sent to every juri/dewan/display/timer (one room) | audit 05 §3.1/§7.3 | Preserve |
| Q44 | `input-skor` has no optimistic UI; the page updates on the broadcast | `tanding-juri.js:72-82`; audit 05 §7.3 | Preserve |
| Q45 | Announcement form `url` open-redirect and PDF `printed_url` SSRF were fixed server-side | `tanding-live.ts:526-533`; `handlers/tanding.ts:72-110`; plan §6 #2/#3 | Preserve the fixes; React passes same-origin paths |

---

## 9. Open decisions and risks

1. **Print inside the SPA.** Puppeteer prints `?for_printed=1` over HTTP. The SPA
   must render the sheet from the loader and be idle under `networkidle2`
   (`src/exports/pdf.ts:439-443`). Disable the socket in print mode; verify with
   a real Chromium run that `data-pertandingan`-derived numbers are painted
   before the PDF snapshot (`tests`/route probe).
2. **Refresh semantics.** Legacy reloads the whole page because the URL is
   arena-scoped and the active match changes. React can refetch the loader and
   remount by `pertandingan.id`; either way a late `data-pertandingan` from the
   old room must not paint the new match — key the state by match id.
3. **Timer visibility.** The timer page hides its own clock; recommend showing it
   (operator feedback) as an explicit small UX change, but keep the emit payloads
   identical.
4. **Top/bottom colours.** Dewan vs display disagree (Q28). Unifying them changes
   a visible screen; keep per-screen colours unless the product owner decides.
5. **`beregu`/`jenis` fallback.** Loader `tipe` comes from
   `getTipeSeni` (fixed); a legacy category with NULL `jenis` and a non-matching
   name still falls back to `ganda` (audit 04 B1). Keep the fallback for parity;
   log a warning.
6. **Room/auth.** No auth on the socket (`contract.ts:26-27`; audit 05 §1.1);
   out of scope for the UI port but must stay a release blocker for the real
   deployment (rewrite plan D7). Do not “fix” by changing the wire contract in
   this workstream.
7. **CDN.** `glow-css` and any font/image CDN must be vendored for offline
   venues; only `/socket.io` and static assets should be network dependencies.
8. **`web/` foundation dependencies.** `socket.io-client@4.8.4` and RDT are
   already declared (`web/package.json:19,17`), but `web/src` has no
   `PertandinganLayout`, `useSocket` or live styles yet; foundation must add the
   shared primitives (`docs/REACT_FULL_MIGRATION.md:120-131`) before
   `live-tanding`/`live-seni` can land.

---

### Appendix A — exact S→C payloads consumed (copy from the contract)

```ts
// data-pertandingan (src/realtime/contract.ts:221-235)
{ id, ronde, merah, biru, kelas, nomor_partai,
  dewanJuri: { "1".."5": { nama, nomorJuri, penilaian: Nilai[] } },
  pemenang?: 'MERAH'|'BIRU'|'-', alasan_kemenangan?: string,
  skor_merah?: number, skor_biru?: number, updated_at?: string,
  hasil_seri?: [{ nomor_juri, pemenang }] }

// data-pertandingan-seni (src/realtime/contract.ts:244-254)
{ id?, kategori, pesilat, nomor_pool, nomor_penampil,
  dewanJuri?: { "1".."5": JuriSeni | JuriGanda },
  tanggal_pertandingan?, skor_akhir?: SkorAkhir|null, diskualifikasi? }

// kontrol-ronde (S->C)  -> bare number 1..3 (contract.ts:406-407)
// timer-command (S->C)  -> verbatim echo of the C->S object (contract.ts:286-302, 408)
// refresh (S->C)        -> no payload; legacy does window.location.reload() (contract.ts:409-410)
```

### Appendix B — exact C→S payloads (per screen)

```ts
get-data-pertandingan          { pertandinganId }
get-data-pertandingan-seni     { pertandinganId }
input-skor                     { pertandinganId, nomorJuri, nilai:{sudut,ronde,indikator,nilai,nilaiString} }
hapus-skor                     { pertandinganId, nomorJuri, ronde, sudut }
kontrol-ronde                  { pertandinganId, ronde }
timer-command                  { command:'start'|'stop'|'reset'|'set', countdown? }
input-skor-pengurangan         { pertandinganId, nomorJuri, nilai:{nomorJurus, nilai:-1} }
input-skor-kemantapan          { pertandinganId, nomorJuri, nilai }
input-skor-hukuman             { pertandinganId, nomorJuri, hukuman:{kategori, nilai:-5|-10} }
hapus-skor-hukuman             { pertandinganId, nomorJuri }
set-diskualifikasi             { pertandinganId, nomorJuri }
seni-pengumuman-skor           { pertandinganId }
input-skor-ganda               { pertandinganId, nomorJuri, nilai, kategoriNilai }
input-skor-hukuman-ganda       { pertandinganId, nomorJuri, kategori }
hapus-skor-hukuman-ganda       { pertandinganId, nomorJuri }
refresh-pertandingan           bare pertandinganId
```

(Definitions: `src/realtime/contract.ts:260-373`.)

### Appendix C — source files read for this spec

Views: `layouts/{pertandingan,gelanggang,layout}.edge`, `tanding/{admin,dewan,display,juri,timer}.edge`,
`seni/admin.edge`, `seni/jadwal.edge`, `seni/{tunggal,ganda,regu}/{dewan,display,juri,timer}.edge`,
`partials/{mustache,pengumuman,flash}.edge`.

Client: `common/{globals,model,socketEvent,utils}.js`, `helpers.js`, `assets/js/modul/{tanding-*,tunggal-*,ganda-*,regu-*,setup}.js`,
`public/js/digisilat-admin.js`, `public/pertandingan/socket.io.min.js` (v4.1.2 header),
`assets/css/{application,helper}.css`, `starter-template.css`.

Server: `src/realtime/{contract,handlers}.ts`, `src/http/handlers/{tanding,seni}.ts`,
`src/domain/{tanding-live,seni-live,jadwal-seni}.ts`, `src/domain/payloads/{tanding,seni}.ts`,
`src/exports/pdf.ts`, `src/api/{index,csrf}.ts`, `src/api/screens/tournaments.ts`,
`src/routes/manifest.ts`, `src/http/react-manifest.ts`.

Docs: `docs/audit/{03-tanding-engine,04-seni-engine,05-realtime}.md`,
`docs/REACT_FULL_MIGRATION.md`.
