# 05 — Realtime layer audit (socket.io, server + client)

Branch `rewrite`, commit `5ab4049`. Legacy AdonisJS 4.1 / Node app "DigiSilat".
Everything below is read from the tree; all references are `path:line`.

The realtime layer is **one file on the server** (`start/socket.js`, 158 lines) and **19
jQuery IIFE modules on the client**. There are **no inline socket scripts in any `.edge`
view** (verified: the only `.edge` hit for `socket` is `<script src=".../socket.io.min.js">`).
The client therefore always goes through the shared factory `DigiSilat.createSocket()`.

---

## 0. Inventory

### Server

| File | Role |
|---|---|
| `server.js:20-25` | `new Ignitor(...).preLoad('start/socket').fireHttpServer()` — socket module is preloaded, not a provider |
| `start/socket.js:1-8` | instantiates services, `const io = use('socket.io')(Server.getInstance())` |
| `start/socket.js:10-158` | the entire event surface |
| `start/app.js:13-22` | providers: no socket provider; `@adonisjs/cors`, `@adonisjs/shield`, `@adonisjs/session` are active |
| `app/Services/TandingService.js` | payload builder + all tanding DB writes |
| `app/Services/SeniService.js` | payload builder + all seni DB writes/scoring math |
| `app/Controllers/Http/TandingController.js:48-78` | renders the 4 tanding pages, resolves the *active* match |
| `app/Controllers/Http/SeniController.js:15-43` | renders the 4×3 seni pages, resolves tipe seni + active match |

### Client

| File | Opened by view | Line ref |
|---|---|---|
| `public/pertandingan/common/globals.js` | every page via `layouts/pertandingan` | factory `133-138`, global handlers `125-132`, seni button `214-219` |
| `.../assets/js/modul/tanding-juri.js` | `tanding/juri.edge:328` | |
| `.../modul/tanding-admin.js` | `tanding/dewan.edge:464` | |
| `.../modul/tanding-timer.js` | `tanding/timer.edge:81` | |
| `.../modul/tanding-display.js` | `tanding/display.edge:145` | |
| `.../modul/tunggal-juri.js` / `ganda-juri.js` / `regu-juri.js` | `seni/<t>/juri.edge:439/307/379` | |
| `.../modul/tunggal-admin.js` / `ganda-admin.js` / `regu-admin.js` | `seni/<t>/dewan.edge:316/286/344` | |
| `.../modul/tunggal-timer.js` / `ganda-timer.js` / `regu-timer.js` | `seni/<t>/timer.edge:31` | |
| `.../modul/tunggal-display.js` / `ganda-display.js` / `regu-display.js` | `seni/<t>/display.edge:127/135/129` | |
| `public/js/digisilat-admin.js:442-637` | gelanggang/admin + jadwal pages via `layouts/gelanggang` / `layouts/layout` | |
| `.../modul/{tunggal,ganda,regu}-kontrol.js`, `setup.js` | **orphaned** — no view includes them (grep: 0 hits). They still call `io('/ganda')`, `io()`, `koneksi`, `get-data-turnamen`, `simpan-data-turnamen`, `pengumuman`, `refreshGanda`, `doRefreshGanda` — none of which exist server-side | |

Layout script order (`resources/views/layouts/pertandingan.edge:54-74`): jQuery → bootstrap →
dataTables → select2 → **`/pertandingan/socket.io.min.js:59`** → html2canvas → underscore →
dayjs → `common/utils.js` → `common/socketEvent.js` → `common/model.js` → `common/globals.js`
→ helpers → serialize-object → vex → jquery-confirm → mustache → `js/digisilat-admin.js`.
`layouts/gelanggang.edge:68,70` and `layouts/layout.edge:176,178` load only
`socket.io.min.js` + `js/digisilat-admin.js` (no `globals.js`, no `easytimer`).

---

## 1. Connection handshake

### 1.1 Server side

`start/socket.js:10-15`:

```js
io.on('connection', async function(socket){
    var query = socket.handshake.query
    var room = `${query.type}-${query.pertandinganId}`
    socket.join(room)
    socket.on('disconnect', function() {});
```

* Query keys read: **`type`** and **`pertandinganId`**. A third key **`name`** is sent by
  every client (`globals.js:134`, `digisilat-admin.js:448,456`) but **never used** server-side.
* Values are the raw query strings (`socket.handshake.query` is `Record<string,string>`), so
  `room` is a string such as `tanding-12`, `tunggal-5`, `ganda-7`, `regu-9`, `seni-12`.
* No validation: missing query → room literally `"undefined-undefined"`; every such page
  (e.g. `setup.js:3` `io()`) shares that junk room.
* No auth/authorisation at handshake: no cookie/session check, no CSRF check, no
  tournament scoping. Anyone who can reach `/socket.io/` may join any room and write scores.
* `disconnect` handler is empty; room membership is dropped by socket.io automatically.
* Every handler broadcasts with the **closure `room`**, *not* with `data.pertandinganId`
  (see §3.3) — a cross-match correctness bug.

### 1.2 Client factory

`public/pertandingan/common/globals.js:125-138`:

```js
setGlobalEvent: function(socket) {
    socket.on('connect', ...)                 // console.log only
    socket.on('refresh', function() { window.location.reload(); })   // 129-131
},
createSocket: function(type, name, pertandinganId) {
    var socket = io({ query: { type: type, name : name, pertandinganId: pertandinganId } });
    this.setGlobalEvent(socket);
    setSeniEvent(socket, pertandinganId)      // binds .js-seni-pengumuman-skor
    return socket
}
```

`io(...)` is called with **no URL/path/transports/options** beyond the query — defaults apply
(same origin, path `/socket.io`, transports `polling`→`websocket`, reconnection on).

### 1.3 Every page and its exact query values

`pertandinganId` always comes from `resources/views/layouts/pertandingan.edge:36`
`<input type="hidden" name="pertandingan_id" value="{{ pertandingan.id }}" />`, i.e. the
**active match of that gelanggang/pool** resolved by
`PertandinganService.getPertandinganAktif()` (`TandingController.js:68`) /
`getPertandinganSeniAktif()` (`SeniController.js:33`).

| View (URL) | Module + line | `type` | `name` | `pertandinganId` | Resulting room |
|---|---|---|---|---|---|
| `tanding/juri.edge` (`/tanding/gelanggang/:g/juri`) | `tanding-juri.js:42-43` | `"tanding"` | `"Tanding Juri"` | hidden input | `tanding-<id>` |
| `tanding/dewan.edge` (`/tanding/gelanggang/:g/dewan`) | `tanding-admin.js:31` | `"tanding"` | `"Tanding Dewan"` | hidden input | `tanding-<id>` |
| `tanding/timer.edge` (`/tanding/gelanggang/:g/timer`) | `tanding-timer.js:6` | `"tanding"` | `"Tanding Timer"` | hidden input | `tanding-<id>` |
| `tanding/display.edge` (`/tanding/gelanggang/:g/display`) | `tanding-display.js:106` | `"tanding"` | `"Tanding Display"` | hidden input | `tanding-<id>` |
| `seni/tunggal/juri.edge` (`/seni/pool/:p/juri`) | `tunggal-juri.js:14` | `"tunggal"` | `"Tunggal Juri"` | hidden input | `tunggal-<id>` |
| `seni/tunggal/dewan.edge` | `tunggal-admin.js:6` | `"tunggal"` | `"Tunggal Dewan"` | hidden input | `tunggal-<id>` |
| `seni/tunggal/timer.edge` | `tunggal-timer.js:6` | `"tunggal"` | `"Tunggal Timer"` | hidden input | `tunggal-<id>` |
| `seni/tunggal/display.edge` | `tunggal-display.js:17` | `"tunggal"` | `"Tunggal Display"` | hidden input | `tunggal-<id>` |
| `seni/ganda/*` | `ganda-juri.js:78`, `ganda-admin.js:6`, `ganda-timer.js:6`, `ganda-display.js:11` | `"ganda"` | `"Ganda Juri" / "Ganda Dewan" / "Ganda Timer" / "Ganda Display"` | hidden input | `ganda-<id>` |
| `seni/regu/*` | `regu-juri.js:12`, `regu-admin.js:6`, `regu-timer.js:6`, `regu-display.js:16` | `"regu"` | `"Regu Juri" / "Regu Dewan" / "Regu Timer" / "Regu Display"` | hidden input | `regu-<id>` |
| `tanding/admin.edge` (`/tanding/gelanggang/:g`) | `digisilat-admin.js:444-449` | `"tanding"` | `"gelanggang"` | `.js-gelanggang__mulai-pertandingan` **first** `data-id` (`tanding/admin.edge:53,55`), **not** the active id | `tanding-<button-id>` |
| `seni/admin.edge` (`/seni/pool/:p`) | `digisilat-admin.js:452-457` | `"seni"` | `"gelanggang"` | `.js-gelanggang__mulai-pertandingan-seni` first `data-id` (`seni/admin.edge:41,43,82,84`) | `seni-<button-id>` |
| `jadwal/tanding.edge` | `digisilat-admin.js:444-449` | `"tanding"` | `"gelanggang"` | first `.js-gelanggang__mulai-pertandingan` `data-id` (`jadwal/tanding.edge:172,174`) | `tanding-<id>` |
| `jadwal/seni.edge` | `digisilat-admin.js:452-457` | `"seni"` | `"gelanggang"` | first `.js-gelanggang__mulai-pertandingan-seni` `data-id` (`jadwal/seni.edge:135,137`) | `seni-<id>` |

Notes:

* The seni `type` is the **kategori type, not `"seni"`**: resolved by
  `PertandinganService.getTipeSeni()` (`app/Services/PertandinganService.js:384-401`, returns
  `tunggal|ganda|regu` from `kategori.jenis`, with a fallback name-sniff that is buggy:
  `else if (s.include(nama), 'ganda')` at `:390` and `:392` uses the comma operator, so
  the branch is always truthy and `'regu'` is unreachable — only the `kategori.jenis`
  override at `:396-399` saves it).
* Therefore the **gelanggang admin page (`seni` room) can never receive seni data
  broadcasts**; it is only used to fire `refresh-pertandingan`. The dewan/juri/timer/display
  pages of the same match are in `tunggal-…`/`ganda-…`/`regu-…`, i.e. a *different* room.
* Admin/jadwal pages have **no `input[name=pertandingan_id]`** (they use `layouts/gelanggang`
  / `layouts/layout`) and no `data-pertandingan` listener.
* `tanding/juri.edge:6-8` optionally pre-selects a juri from `?nomor_juri=N`
  (`request_params.nomor_juri`, passed by `TandingController.halaman` `:66,75`). The admin
  page's links (`tanding/admin.edge:115`) do **not** add it, so in practice the juri picks
  their number in `#modalJuri` each session. Seni juri pages never use a query param.

---

## 2. Event catalog (server handlers)

Every server handler is an `async` callback with **no try/catch**: a rejected DB promise
becomes an unhandled rejection and the client gets no reply.

### C→S `get-data-pertandingan`
* Payload: `{ pertandinganId: string|number }` (`tanding-juri.js:38,67`, `tanding-admin.js:35`,
  `tanding-timer.js:13`, `tanding-display.js:103`).
* Handler `start/socket.js:17-21`. Guard: `if (!data.pertandinganId) return;`.
* Side effect: **read only** — `tandingService.getPertandinganData(id)`.
* S→C: `data-pertandingan` to `room` (`:20`).

### C→S `input-skor`
* Payload: `{ pertandinganId, nomorJuri: number|string, nilai: Nilai }` (`tanding-juri.js:77-81`).
  `Nilai` = `new DigiSilat.Nilai(sudut, ronde, indikator, nilai, nilaiString)`
  (`globals.js:98-104`) where `sudut ∈ {"merah","biru"}`, `ronde ∈ 1..3` (numeric),
  `indikator ∈ {"+","-"}` (`"plus"→"+"`, else `"-"`, `tanding-juri.js:74`),
  `nilai` is the raw `data-poin` (number, e.g. `1,2,3,4,-1,-2,-5,-10`),
  `nilaiString` is `data-poin-string` if present else `data-poin`
  (so `"1+1"`, `"1+2"`, `"1+3"` stay strings; plain points stay numbers).
* Handler `start/socket.js:23-29` → `TandingService.inputSkor` (`:74-78`) which does
  `pertandinganData.dewanJuri[nomorJuri].penilaian.push(nilai)` then **rewrites the whole
  `data_pertandingan` JSON column** (`setPertandinganData` `:65-72`) via
  `Pertandingan.find(id).save()`.
* S→C: `data-pertandingan` (fresh full payload, re-read from DB) to `room` (`:28`).

### C→S `hapus-skor`
* Payload `{ pertandinganId, nomorJuri, ronde, sudut }` (`tanding-juri.js:87-92`).
* Handler `start/socket.js:31-37` → `TandingService.hapusSkor` (`:80-90`): finds the **last**
  `penilaian` entry with `n.ronde === ronde && n.sudut === sudut`, splices it, saves.
  Returns `null` (⇒ no broadcast) when nothing matches (`:85`).
* S→C: `data-pertandingan`.

### C→S `kontrol-ronde`
* Payload `{ pertandinganId, ronde }` (`tanding-timer.js:31`, ronde is numeric state).
* Handler `start/socket.js:39-43`: guard `if (!data.ronde) return false`; then
  `TandingService.kontrolRonde` (`:92-100`) clamps to `1..3`, writes `data.ronde`, saves.
* S→C: **`kontrol-ronde`** with a **bare number** (`:42`), to `room`.
* Consumed by `tanding-juri.js:56-59`, `tanding-timer.js:38-41`, `tanding-display.js:140-143`.
* If the match row is missing, `kontrolRonde` throws (`data.ronde = ronde` on `undefined`,
  `TandingService.js:96-97`) — unhandled rejection, no reply.

### C→S `timer-command`  → S→C `timer-command` (verbatim echo)
* Payload (from timer pages only): `{ command: "start"|"stop"|"reset"|"set", countdown?: number }`.
* Handler `start/socket.js:45-47` is a pure relay: `io.to(room).emit('timer-command', data)`.
  **Nothing is persisted, validated, re-ordered or timestamped** — the server is a dumb
  repeater, so clock state is not recoverable after a reload (§4).
* Sender table:
  * `tanding-timer.js:73` `{countdown, command:'set'}`; `:77` `{command:'start'}`;
    `:81` `{command:'stop'}` (**no countdown**); `:87` `{command:'reset'}`;
    `:95` `{countdown, command:'set'}` from `.js-timer-add` presets (`tanding/timer.edge:27-31`).
  * `tunggal-timer.js:38,42,46,58,70` / `ganda-timer.js:38,42,46,58,70` /
    `regu-timer.js:38,42,46,58,70` — same commands, but **`stop` includes
    `countdown: state.countdown`** (`:46`).
* Consumers: `tanding-display.js:161-179`, `tunggal-display.js:157-180`,
  `ganda-display.js:132-154`, `regu-display.js:154-176`. Timer pages themselves do **not**
  listen (the echo is harmless). The `set`/`stop` semantics differ between tanding and seni
  (§6.5).
* Because the echo goes to the room, the sender also receives it; a second browser tab on
  the same timer page would double-apply (idempotent-ish for `start`/`stop`, destructive
  for `reset`).

### C→S `get-data-pertandingan-seni`
* Payload `{ pertandinganId }` (`tunggal-juri.js:16,27`, `ganda-juri.js:79,155`,
  `regu-juri.js:14,27`, `*-admin.js:9`, `*-display.js:14/20`).
* Handler `start/socket.js:52-59` → `seniService.getPertandinganData(id)` (`SeniService.js:20-35`).
* S→C: **`data-pertandingan-seni`** to `room` (`:54`). Note: this is a *broadcast*, so one juri
  opening the page re-renders every screen of that match.

### C→S `input-skor-pengurangan` (tunggal & regu)
* Payload `{ pertandinganId, nomorJuri, nilai: { nomorJurus, nilai: -1 } }`
  (`tunggal-juri.js:232-236` uses numeric `currentJurus`; `regu-juri.js:312-317` passes
  `String(currentJurus)` — mixed types).
* Handler `start/socket.js:61-67` → `SeniService.inputSkorPengurangan` (`:99-106`):
  refuses (returns `false`, no broadcast) if `getNilaiJurus(juri, nomorJurus) < 1`;
  otherwise pushes into `dewanJuri[n].pengurangan` and saves.
* S→C: `data-pertandingan-seni`.

### C→S `input-skor-kemantapan` (tunggal & regu → field `kemantapan`)
* Payload `{ pertandinganId, nomorJuri, nilai: number }` (`tunggal-juri.js:313-317`,
  `regu-juri.js:321-325`).
* Handler `start/socket.js:69-75` → `SeniService.inputSkorKemantapan` (`:108-112`) overwrites
  `dewanJuri[n].kemantapan`.
* S→C: `data-pertandingan-seni`.

### C→S `input-skor-hukuman` (tunggal & regu → array `hukuman`)
* Payload `{ pertandinganId, nomorJuri, hukuman: { kategori, nilai } }`
  (`tunggal-juri.js:267-271`, `regu-juri.js:253-257`). `NilaiHukuman` (`tunggal-juri.js:139-143`,
  `regu-juri.js:139-143`) sets `nilai = -10` for `kategori === "w-10"`, else `-5`.
  `kategori ∈ {keluar-garis, salah-pakaian, mengeluarkan-suara, senjata-lepas, w-5, w-10}`
  (buttons in `seni/tunggal/juri.edge`); client de-dupes `salah-pakaian` and `w-*`
  (`tunggal-juri.js:244-255`, `regu-juri.js:228-239`) — **the server does not de-dupe**.
* Handler `start/socket.js:77-83` → `SeniService.inputSkorHukuman` (`:114-118`) pushes and saves.
* S→C: `data-pertandingan-seni`.

### C→S `hapus-skor-hukuman`
* Payload `{ pertandinganId, nomorJuri }` (`tunggal-juri.js:337-340`, `regu-juri.js:300-303`).
* Handler `start/socket.js:85-91` → `SeniService.hapusSkorHukuman` (`:120-124`) sets
  `hukuman = []`.
* S→C: `data-pertandingan-seni`.

### C→S `set-diskualifikasi`
* Payload `{ pertandinganId, nomorJuri }` (`tunggal-juri.js:327-330`, `ganda-juri.js:236-239`,
  `regu-juri.js:329-332`).
* Handler `start/socket.js:93-99` → `SeniService.setDiskualifikasi` (`:126-130`) sets
  `dewanJuri[n].diskualifikasi = true` (never cleared by any event — only a fresh match).
* S→C: `data-pertandingan-seni`. All seni clients treat **one** disqualification as "whole
  performance DIS" (`tunggal-display.js:28-39`, `regu-display.js:27-35`, `ganda-display.js:27-35`).

### C→S `input-skor-ganda`
* Payload `{ pertandinganId, nomorJuri, nilai: number, kategoriNilai }` (`ganda-juri.js:220-227`)
  with `kategoriNilai ∈ {"teknik-serang-bela","kekompakan","penghayatan","no-state"}`
  (`ganda-juri.js:5-10`).
* Handler `start/socket.js:110-116` → `SeniService.inputSkorGanda` (`:293-304`):
  `teknik-serang-bela → nilaiSerangBela`, `kekompakan → nilaiKemantapan`,
  `penghayatan → nilaiPenghayatan`; **`no-state` is silently ignored but still saved and
  broadcast** (`:302-303`).
* S→C: `data-pertandingan-seni`.

### C→S `input-skor-hukuman-ganda`
* Payload `{ pertandinganId, nomorJuri, kategori }` (`ganda-juri.js:228-234`), `kategori` is
  one of the 7 keys in `dewanJuri[n].nilaiHukuman` (`app/DTO/pertandingan_ganda.json`).
* Handler `start/socket.js:118-124` → `SeniService.inputSkorHukumanGanda` (`:306-314`):
  `nilaiHukuman[kategori] += 1` inside `try/catch` that only `console.log`s.
* S→C: `data-pertandingan-seni`.

### C→S `hapus-skor-hukuman-ganda`
* Payload `{ pertandinganId, nomorJuri }` (`ganda-juri.js:214-217`).
* Handler `start/socket.js:126-132` → `SeniService.hapusHukumanGanda` (`:316-326`): zeroes
  every hukuman counter.
* S→C: `data-pertandingan-seni`.

### C→S `seni-pengumuman-skor`
* Payload `{ pertandinganId }`; emitted by the "Pengumuman Skor" button on all three seni
  dewan pages (`seni/tunggal/dewan.edge:304`, `ganda/dewan.edge:274`, `regu/dewan.edge:332`),
  handler bound once per socket in `globals.js:214-219`.
* Handler `start/socket.js:101-105` uses the **handshake `query.type`** (not the payload) to
  choose the scoring routine: `SeniService.setPengumumanSkor` (`:132-141`) →
  `setPengumumanSkorTunggal` (`:143-156`) / `…Regu` (`:158-171`) / `…Ganda` (`:173-186`).
  Writes `data_pertandingan.skor_akhir` **and** `pertandingan_seni.skor_akhir` +
  `tanggal_pertandingan = now()` in the same call.
* S→C: `data-pertandingan-seni`; displays then reveal the max/min tables
  (`tunggal-display.js:105-139`, `ganda-display.js:63-98`, `regu-display.js:103-137`) and
  dewan pages print the date (`tunggal-admin.js:41-43`, `ganda-admin.js:87-89`,
  `regu-admin.js:62-64`).
* `skor_akhir` = `{ juriTeratas, juriTerendah, totalNilai, nilaiTeratas, nilaiTerendah }`
  (`SeniService.js:230-250` / `:328-348`); `juriTeratas`/`juriTerendah` are **full juri
  objects** (so the payload embeds them a second time).

### C→S `refresh-pertandingan`
* Payload: **a bare id**, not an object — `socket.emit('refresh-pertandingan', aktifId)`
  (`digisilat-admin.js:609,633`). `aktifId = $(this).data("aktif")` (`:594,618`), rendered by
  `data-aktif="{{pertandinganAktif.id}}"` (`tanding/admin.edge:53,55`, `seni/admin.edge:41,43,82,84`).
  jQuery `.data()` coerces `"12"` → number `12`. On jadwal pages the buttons have **no**
  `data-aktif` (`jadwal/tanding.edge:172,174`, `jadwal/seni.edge:135,137`) ⇒ `undefined` ⇒ the
  `if (socket && aktifId)` guard skips the emit.
* Handler `start/socket.js:137-156` (the type-based block at `:138-148` is commented out):
  `roomNames = Array.from(io.sockets.adapter.rooms.keys())`, then
  `_.filter(rooms, name => name.indexOf(aktifId) >= 0)` and
  `_.each(filtered, r => io.to(r).emit('refresh'))`.
* S→C: **`refresh`** to every matching room; the handler is global
  (`globals.js:129-131`) and does `window.location.reload()`.
* This is the mechanism that moves every screen of a gelanggang to the newly started match
  (the page URLs are gelanggang-based, so a reload re-resolves the active match). It is also
  the most fragile part (§3.2).

### Events with no server handler (dead client code)

| Event | Emitted at | Server handler |
|---|---|---|
| `koneksi-juri` | `tanding-juri.js:37,66` | none |
| `detilkoneksijuri` | `regu-juri.js:23` | none |
| `pengumuman-pemenang` | `tanding-timer.js:35` (button `.js-tanding-kontrol__pengumuman-pemenang` does not exist in `tanding/timer.edge`) | none — yet `tanding-admin.js:52-58` listens for it |
| `koneksi`, `get-data-turnamen`, `simpan-data-turnamen` | orphan `setup.js` | none |
| `pengumuman`, `refreshTunggal`, `refreshGanda`, `refreshRegu`, `doRefresh*` | orphan `*-kontrol.js` | none |

Server-emitted events with **no live consumer**: none (all four `data-*`, `kontrol-ronde`,
`timer-command`, `refresh` are consumed). `pengumuman-pemenang` is C→C dead.

---

## 3. Room / broadcast semantics

### 3.1 Rooms

* Room = `"<type>-<pertandinganId>"`; one room per **match**, containing all 4 tanding page
  types (`tanding-<id>`) or all 4 pages of one seni discipline (`tunggal-<id>` etc.).
* All **five juri** of a match share **one** room — there is no `juri-N` room.
* Isolation between gelanggang/pools is by *match id*, not by gelanggang/pool number:
  page → active match → room. Two gelanggang running matches 12 and 34 get `tanding-12` and
  `tanding-34`. There is no `gelanggang-N` room at all.
* Multi-tournament isolation: none — ids are global, rooms are global.
* Admin/jadwal pages join `tanding-<first-button-id>` / `seni-<first-button-id>`; these rooms
  carry no data (the admin page registers no data listener) and exist mainly as a broadcast
  source for `refresh-pertandingan`.
* `io.sockets.adapter.rooms.keys()` also contains **private rooms named after each
  `socket.id`** — a fact `refresh-pertandingan` accidentally relies on (§3.2).

### 3.2 `refresh` fan-out (exact behaviour, incl. defects)

1. Operator clicks "Mulai"/"Hentikan" on a gelanggang page (`digisilat-admin.js:591-613`
   tanding, `:615-637` seni).
2. AJAX `POST` to `TandingController.mulaiPertandingan` / `SeniController.mulaiPertandingan`
   (`tanding/admin.edge:53` `route('TandingController.mulaiPertandingan')`), which flips
   statuses and initialises `data_pertandingan` if blank
   (`TandingController.js:17-46`, `SeniController.js:45-73`).
3. On success: `socket.emit('refresh-pertandingan', aktifId)` (the *previous* active id),
   then the operator's own page is reloaded (`window.location.reload()` at `:611,635`).
4. Server filters **all room names by substring** `name.indexOf(aktifId) >= 0` and emits
   `refresh` to each (`socket.js:150-155`).
5. Every page in those rooms reloads (`globals.js:129-131`). Because the URL pins the
   gelanggang/pool, the reload renders the *new* active match and its pages re-fetch data.

Defects to preserve-or-fix consciously:

* **Substring, not equality.** `aktifId = 12` matches `tanding-12`, `tunggal-12`, … but also
  `tanding-123`, `tanding-1200`, `ganda-312`. With single-digit ids (`aktifId = 5`) it matches
  every room containing "5" (`tanding-15`, `tanding-25`, …) **plus ~27 % of 20-char socket ids**
  (base64url alphabet contains digits) ⇒ unrelated screens reload mid-match.
* **Cross-kind bleed.** `aktifId = 12` also reloads `tunggal-12`, `ganda-12`, `regu-12`,
  i.e. a tanding operator can reload seni screens that happen to share the id. (This is
  arguably what makes the seni `seni-…` room useful, since dewan pages are not in it.)
* `aktifId` undefined/empty ⇒ no emit (guard at `:608,632`), so **jadwal pages cannot refresh
  anything**.
* The refresh also reloads the **previous** match's screens *before* they switch, and there is
  no way to target a specific page kind — timer state is lost, the modal juri selection is
  lost, seni juri must re-pick their number.
* If no match is `BERJALAN` after the change, the reloaded page renders `pertandingan = null`
  (`TandingController.js:65-78` passes it straight to the view, and views dereference e.g.
  `tanding/juri.edge:14` `{{pertandingan.kelas.nama}}`) ⇒ error page, and no socket is opened
  again until an operator starts a match.

### 3.3 Broadcasts use the *connection's* room, not the payload id

Every handler derives `room` from the connecting socket's handshake (`socket.js:12`) and then
`io.to(room).emit(...)`. So:

* A page joined to `tanding-12` that emits `input-skor` with `pertandinganId = 34` **writes
  match 34 but broadcasts to room `tanding-12`**. Only a stale/erroneous page (or a
  bookmarked tab from an older match) can trigger this, but it silently corrupts another
  match's scoreboard while updating the wrong screens.
* Same for `get-data-pertandingan`: the reply is broadcast to the asker's room even if it
  asked about another id.
* Consequence for a rewrite: the payload id must be validated against room membership (or the
  room derived from the payload and the socket authorised for it).

---

## 4. Reconnect, refresh, initial fetch, polling

### 4.1 Initial fetch per page

| Page | Trigger | Line |
|---|---|---|
| tanding juri | `$(document).ready` **only if** a juri number is known; otherwise after `#modalJuri` submit | `tanding-juri.js:32-40`, `:62-70` |
| tanding dewan | `socket.on('connect')` | `tanding-admin.js:33-36` |
| tanding timer | `$(document).ready` | `tanding-timer.js:12-15` |
| tanding display | `$(document).ready` (after `setWarnaRonde(1)`) | `tanding-display.js:101-106` |
| seni juri (all) | **at module load**, before a juri number exists (`state.nomorJuri = null` ⇒ handler bails at `data.dewanJuri[null]`), then again after `.js-*-juri__connect` | `tunggal-juri.js:16,27`, `ganda-juri.js:79,155`, `regu-juri.js:14,27` |
| seni dewan | `socket.on('connect')` | `tunggal-admin.js:8-10`, `ganda-admin.js:8-10`, `regu-admin.js:8-10` |
| seni display | `socket.on('connect')` | `tunggal-display.js:19-21`, `ganda-display.js:13-15`, `regu-display.js:18-20` |
| seni timer | none — never fetches data, only exchanges `timer-command` | `*-timer.js` |
| admin/jadwal | none | `digisilat-admin.js:461-463` logs `connect` only |

The dewan pages are effectively **read-only projections** of the JSON blob: they never emit
anything except (seni) `seni-pengumuman-skor`.

### 4.2 Reconnect

`socket.io.min.js` is v4.1.2 with default options: `reconnection: true`,
`reconnectionAttempts: Infinity`, `reconnectionDelay: 1000`, `randomizationFactor: 0.5`,
`timeout: 20000`, `transports: ["polling","websocket"]` (upgrade after handshake). No
`reconnection`/`auth`/`autoConnect` options are overridden anywhere (grep).

On reconnect the server creates a **new** socket and re-runs `connection`, re-joining the room
from the (unchanged) query string. But the client only re-requests data on `connect` for the
dewan/display pages listed above; **`tanding-juri`, `tanding-timer`, `tanding-display` and all
seni juri pages only fetch on page load**, so after a dropped wifi they show stale numbers
until the next broadcast or a global `refresh` reload. A `timer-command` lost during the
outage is lost forever (server keeps no clock state), so timer and display desynchronise
until an operator re-`set`s.

`socket.emit` while disconnected is buffered by the client and flushed on reconnect (not
`volatile`), which can replay a stale score input long after the fact — the server will
happily apply it.

### 4.3 Polling fallbacks

**None.** No `setInterval`/`setTimeout` in any `modul/*.js` (grep: 0 hits); no HTTP polling of
`get-nilai` (`start/routes.js:98` exists but no client in scope calls it); no `fetch`/`$.ajax`
that reads match state. The only HTTP touchpoints are the operator actions: start/stop match,
`pengumuman-pemenang-baru` (form POST, `partials/pengumuman.edge:8`), and the PDF export
(`tanding-admin.js:104-109`). All live state is push-only.

---

## 5. Versions, protocol, transports, CORS

| Item | Value | Evidence |
|---|---|---|
| Server `socket.io` | **4.1.2** (`^4.1.2`) | `package.json` dependencies; `package-lock.json:7837-7846` |
| `engine.io` (transitive) | 5.1.1, `ws ~7.4.2` | `package-lock.json:7848-7870` |
| `socket.io-parser` | 4.0.4, `socket.io-adapter` 2.3.1 (in-memory) | `package-lock.json` |
| Client bundle | **4.1.2** | `public/pertandingan/socket.io.min.js` header: `Socket.IO v4.1.2` |
| Bundled libs | jQuery 3.5.1 (`layouts/gelanggang.edge:59`) / `lib/jquery.min.js` (pertandingan layout `:54`), underscore (`:61`), easytimer **4.3.1** (`public/pertandingan/lib/easytimer.min.js` header), jquery-confirm, vex, mustache, dayjs | |
| Protocol | Socket.IO protocol **v5** / Engine.IO protocol **4** (`EIO=4`); server and client are the same minor (4.1.2) so no `allowEIO3` / `allowUpgrades` shims are needed | |
| Transports | default **polling → websocket upgrade**; nothing configured server- or client-side | `start/socket.js:6` (`use('socket.io')(Server.getInstance())` with no options), `globals.js:134` (`io({query})`), `digisilat-admin.js:448,456` |
| Path | default `/socket.io/` | same |
| CORS | **socket.io: no `cors` option** ⇒ engine.io v5 emits no CORS headers ⇒ cross-origin browser clients are refused. Adonis `config/cors.js:19` is `origin: false`, but that middleware only covers Adonis routes, not `/socket.io` | `config/cors.js` |
| Adapter | in-memory only; no `@socket.io/redis-adapter` dependency ⇒ **single-process only**, rooms are process-local | `package.json` |
| Auth | none (see §1.1) | `start/socket.js:10-11` |
| Attachment | `use('socket.io')(Server.getInstance())` — Adonis' `http.Server`; `Server` is resolved from the IoC (`start/socket.js:5`) | |
| Interference | Adonis global middleware (BodyParser, Session, Shield/CSRF, AuthInit) does not run for `/socket.io` handshakes because engine.io intercepts upgrade/`.request` before Adonis routing (`start/kernel.js:16-22,56-58`) | |

Practical implication: any change of either side must move **both** `package.json` and
`public/pertandingan/socket.io.min.js` together (v4 server rejects v2/v3 clients unless
`allowEIO3:true`; a v3 client would fail the `EIO=4` handshake).

---

## 6. Client state, DOM, timers per page

Shared models (`public/pertandingan/common/globals.js`):

* `DigiSilat.Juri(nomorJuri)` `:12-97` — `{nama, nomorJuri, penilaian[]}` plus getters
  `getPoin/getMinus/getJatuhan/getNilaiPoin/getTotalRonde/getTotal/getRingkasanNilai/getNilai`.
  `getRingkasanNilai()` `:59-79` returns `{merah,biru,justifikasi}` where exactly one side gets
  `1` if its sum is strictly greater (ties ⇒ both `0`; the "hukuman" tiebreak is commented out
  at `:67-73`). This is the per-juri vote used by the tanding display.
* `DigiSilat.Nilai(sudut, ronde, indikator, nilai, nilaiString)` `:98-104` — the wire object.
* `DigiSilat.State.Juri/Display/Dewan/Timer` `:105-124` (tanding: `Juri{nomorJuri,ronde,juri}`,
  `Display{ronde,dewanJuri,countdown}`, `Dewan{ronde,dewanJuri}`, `Timer{ronde,countdown}`) and
  `:196-211` (seni: no `ronde` except timer/display `countdown`).
* `public/pertandingan/common/model.js` (loaded at layout `:66`) defines global `Juri`, `Nilai`,
  `DewanJuri`, `Pertandingan` constructors — **not referenced** by any module (dead legacy).
* `public/pertandingan/common/socketEvent.js` only exports `{KONEKSI:"koneksi"}` (dead).
* No audio/haptics anywhere (grep `Audio|.play(|mp3` → 0 hits). "Animations" are only CSS
  class toggles: `glow-img-danger` / `glow-img-primary` from `glow-css@0.2.0`, imported from
  **unpkg CDN** in `tanding/display.edge:4-7` (offline venue ⇒ no glow), plus inline
  `background-color`/`color` writes and Bootstrap `bg-primary`. `Odometer` is loaded by the
  gelanggang layout only and unused on these pages.

### 6.1 `tanding/juri.edge` + `tanding-juri.js`

* State: `DigiSilat.State.Juri` `:30`; globals `pertandinganId`, `nomorJuriInput` `:28-29`.
* Mutations: on `data-pertandingan` → `state.juri = new DigiSilat.Juri(nomorJuri)` with
  `juri.penilaian = data.dewanJuri[n].penilaian`, `juri.nama`; `state.ronde = data.ronde`;
  `renderRonde()` (`:44-55`). On `kontrol-ronde` → `state.ronde = ronde` (`:56-59`).
* Picks its own slice only: `data.dewanJuri[state.nomorJuri]`, bails if absent (`:46-47`).
* DOM: `#remot_nomor_juri` (`juri.edge:26`, set `:36,68`), `#remot_ronde` (`:27`, `:25`),
  score cells `.js-tanding-juri__nilai[data-sudut][data-ronde][data-indikator=poin|minus|total]`
  (`juri.edge:78-107`, renderer `:4-13`), totals `.js-tanding-juri__nilai-total[data-sudut]`
  (`:8,12`), modal `#modalJuri` + `.js-tanding-juri-modal-submit` (`juri.edge:288-324`),
  `.js-tanding-juri__finish` = `history.go(0)` (`:60`).
* Emits: `koneksi-juri` (no-op), `get-data-pertandingan`, `input-skor`, `hapus-skor`.
* Button mapping (must be reproduced): `data-indikator="plus"` → `"+"`, else `"-"`;
  `data-poin` values `1,2,3` (`juri.edge:121-166`), `1+1/1+2/1+3` with
  `data-poin-string` (`:175-213`), `-1,-2,-5,-10` (`:229-279`); `Hapus` per side
  `.js-tanding-juri-tombol-hapus[data-sudut]` (`:190-198`).
* No ronde control on this page (ronde comes from the timer page).

### 6.2 `tanding/dewan.edge` + `tanding-admin.js` (read-only)

* State: `DigiSilat.State.Dewan` `:30`; `state.dewanJuri = data.dewanJuri` (`:39`).
* Renders header fields `.js-data-pertandingan__kelas-gender`, `__nomor-partai`,
  `__merah-nama`, `__merah-kontingen`, `__biru-nama`, `__biru-kontingen`
  (`dewan.edge:40-78`, `:60-79`), every juri cell
  `.js-nilai-pertandingan[data-tipe=nilai|jatuhan|minus|total][data-juri][data-ronde][data-sudut]`
  (`dewan.edge:125+`, renderer `:13-27`), winner block `.js-pemenang__sudut|__nama|__kontingen|__alasan`
  (`dewan.edge:330-345`, `:85-102`) and `.js-current-date` (`:81-84`).
  `.js-pemenang__point` is selected (`:57`) but has no element.
* Dead listener: `socket.on('pengumuman-pemenang')` (`:52-58`) — nothing server-side emits it.
* PDF button `.js-dewan-tanding__save-pdf` (`:104-109`, `dewan.edge` form
  `printed_url`/`export-pdf-form`) posts to `TandingController.exportToPdf`
  (`start/routes.js:122`).

### 6.3 `tanding/timer.edge` + `tanding-timer.js`

* State: `DigiSilat.State.Timer` `:5` (`{ronde, countdown}`).
* On `data-pertandingan` → `state.ronde = data.ronde`, `#counterRonde` (`:7-10,14`).
* Ronde buttons `.js-tanding-kontrol__modify-ronde[data-angka=1|-1]` (`timer.edge:67,72`)
  clamp locally then emit `kontrol-ronde` (`:17-32`); `kontrol-ronde` echo re-sets
  `#counterRonde` (`:38-41`).
* Timer: `new easytimer.Timer({precision:"secondTenths", countdown: true})` `:52`;
  `secondTenthsUpdated` stores `state.countdown = timer.getTotalTimeValues().seconds` and writes
  `.js-timer-clock` with `getTimeValues().toString().substring(3)` (⇒ `mm:ss`) `:53-62`.
* Buttons: `.js-timer-set` (`#waktu-timer` number input, `timer.edge:40`) → local set + emit
  `{countdown, command:'set'}`; `.js-timer-start`; `.js-timer-stop` (**no countdown**);
  `.js-timer-reset` (no confirm on tanding); `.js-timer-add[data-time]` presets
  `120/60/30/10/300` (`timer.edge:27-31`).
* Dead: `.js-tanding-kontrol__pengumuman-pemenang` (`:33-36`) — no such element.

### 6.4 `tanding/display.edge` + `tanding-display.js`

* State: `DigiSilat.State.Display` `:5`; on `data-pertandingan` → `setDataPertandingan()`,
  `state.dewanJuri`, `state.ronde` (`:107-110`).
* Live scoring projection (per data payload, recomputed from scratch):
  `renderInitialData` per juri per ronde → `.js-tanding-display__nilai[data-ronde][data-juri][data-sudut]`
  (round totals) and `[data-ronde="total"]` (`:36-41`); `renderPoin` sums each juri's
  `getRingkasanNilai()` vote into `.js-tanding-display-poin-merah` / `.js-tanding-display-poin-biru`
  (`:43-46,123-132`).
* `kontrol-ronde` → `state.ronde` + `setWarnaRonde()` which paints `.js-tanding-display-ronde`
  cells (active = green bg/white text, others white/black) (`:16-25,140-143`).
* When `data.pemenang` is truthy (note: the DTO default is the string `"-"`, truthy!) it calls
  `renderPemenang(data, pemberiPoin, data.hasil_seri)` (`:134-138`) which:
  * resets `.js-tanding-display__nilai[data-ronde=total]` from `sisi-merah/sisi-biru`+glow to
    `sisi-total`, then re-applies `sisi-merah glow-img-danger` / `sisi-biru glow-img-primary`
    per juri that voted for the winner (`:57-88`), and honours `data.hasil_seri`
    (`[{nomor_juri, pemenang:"merah"|"biru"}]`, written by `TandingController.pengumumanPemenangBaru`
    `:116-131`) (`:90-98`);
  * greys the loser `.display-name` (`dimgrey`) and adds `(Pemenang)` to the winner's name
    (`:64-72`);
  * finally `renderPoin(data.skor_merah, data.skor_biru)` overwrites the vote totals with the
    DB scores (`:137`).
* Timer: `countdown: true` (`:149`); `start` → `timer.start({startValues:{seconds: state.countdown}})`;
  `stop` → `timer.stop()`; `reset` → zero + start (no stop); `set` → zero, set, start+stop
  (`:161-179`). `.js-timer-clock` (`display.edge:138`).
* Header/hide: `.js-tanding-display-table-pengumuman` is `.hide()`d (`:28`) but has **no DOM
  element** (dead selector).
* `tanding/display.edge:4-7` is the only external CDN dependency of the layer (glow-css).

### 6.5 Seni displays & timers

* All seni displays use `easytimer.Timer({countdown:false})` (**count up**) —
  `tunggal-display.js:145`, `ganda-display.js:120`, `regu-display.js:142`; tanding uses
  **count down**. Seni `stop` therefore **carries** `countdown` (elapsed seconds) and the
  displays re-seed from it: `tunggal-display.js:161-166`, `ganda-display.js:135-140`,
  `regu-display.js:157-163`. Tanding `stop` carries nothing and the display just
  pauses from its own last tick.
* `tunggal` display: `.js-tunggal-display__nilai-kebenaran|__nilai-kemantapan|__nilai-hukuman|__nilai-total[data-juri]`
  (module `:88-103`), DIS handling short-circuits **before** per-juri rendering
  (`:28-39`), final block `.js-tunggal-display__tabel-max/min/total` with `.max-nomor-juri`,
  `.max-skor`, `.min-nomor-juri`, `.min-skor`, `.total-skor`, `.js-tunggal-display__pengumuman`
  `hidden` removal, `.js-tunggal-display__nomor-juri`, `.js-tunggal-display__pengumuman-juri`
  (`:105-139`).
* `ganda` display: `.js-ganda-display__nilai[data-nilai=teknik-serang-bela|kekompakan|penghayatan][data-juri]`,
  `.js-ganda-display__nilai-hukuman`, `__nilai-total`, `__tabel-max/min/total`
  (`.nomor-juri`, `.skor`), `.js-ganda-display__pengumuman-juri`, plus
  `.daftar-nama-pesilat` and `.kontingen` from `data.pesilat` (`ganda-display.js:22-23`).
  Hukuman is rendered as `"-"+total` (`:47-51`).
* `regu` display: `.js-regu-display__nilai[data-tipe=kebenaran|hukuman|kekompakan|total][data-juri]`,
  `.js-regu-display__nomor-juri`, `.js-regu-display__pengumuman-juri`, `.js-regu-display__pengumuman`
  and `__tabel-max/min/total` (`regu-display.js:26-137`).
* Seni dewan pages: `tunggal-admin.js` renders `.js-tunggal-admin__nilai[data-juri][data-jurus]`
  (+`data-jurus="total"`), `__hukuman`, `__nilai-total`, `__kemantapan`,
  `__display-nilai-total`, `.js-tunggal-admin__total-nilai`, `.js-current-date`
  (`tunggal-admin.js:81-97`, views `seni/tunggal/dewan.edge:98-112,258,268`).
  `ganda-admin.js` renders `.js-nilai__nilai-serang-bela|__nilai-kemantapan|__nilai-penghayatan`,
  `.js-hukuman__*` (`{keluar-garis,senjata-jatuh,senjata-tidak-jatuh,senjata-diluar-arena,
  senjata-tidak-sesuai,w-5,w-10}`), `.js-hukuman__nilai-hukuman`, `.js-nilai__nilai-total`,
  `.js-nilai__display-total`, `#total-nilai`, `.daftar-nama-pesilat`,
  `.js-data-pertandingan__kontingen`, `.js-current-date` (`ganda-admin.js:16-89`).
  `regu-admin.js` renders `.nilai-kebenaran[data-juri][data-jurus]`,
  `.nilai-kebenaran-total`, `.nilai-hukuman`, `.nilai-total`, `.nilai-kekompakan`,
  `.display-total`, `.total-nilai`, `.js-current-date` (`regu-admin.js:16-133`).
* Seni juri pages (heaviest state): `tunggal-juri.js` keeps `tempSkor`, `stateKemantapan`,
  `currentJurus`, `stateWaktu`, `stateDis`, a shadow `JuriTunggal` (`:145-184`) mutated locally
  *before* the socket round-trip, and mutates `state.juri.kemantapan` (`:312`). Renders all 14
  jurus `.js-tunggal-juri__skor-jurus[data-jurus]`, `__nilai-kebenaran`, `__nilai-total`,
  `__nilai-kemantapan`, `__nilai-hukuman`, `__display-hukuman[data-hukuman=...]`
  (`:43-79`). `regu-juri.js` is the same shape with 12 jurus, `.js-regu-juri__*` (note the view's
  select is mis-typed `jd-regu-juri__select-nomor-juri`, `regu-juri.js:22` ⇒ `parseInt(undefined)`
  ⇒ `nomorJuri: NaN` on the request path!). `ganda-juri.js` uses a `tempScore` map keyed by the
  GandaState (`:17-53`) and renders `.js-ganda-juri__display-skor[data-tipe]`,
  `.js-ganda-juri__nilai-hukuman[data-hukuman]`, `.js-ganda-juri__display[data-tipe]`
  (`:93-145`).
* All three seni juri pages open `#modalAwal` on ready and require `.js-*-juri__connect`;
  disqualification opens `#modalDis` (and `#konfirmDis` for confirmation).

### 6.6 Admin/operator page (`digisilat-admin.js`)

* Creates at most one socket (`:442-458`): tanding takes precedence over seni if both selectors
  match (they never do). `type` is `'tanding'`/`'seni'`, `name` is `'gelanggang'`.
* Only emits `refresh-pertandingan`; no data listener, no `refresh` listener.
* Start/stop flow: `$.ajax POST` with `_csrf`, `id`, `nomor_gelanggang|nomor_pool`, `status`
  (`:595-611`, `:619-635`), then emit + reload.

---

## 7. Concurrency and multi-juri behaviour

### 7.1 The one-blob model

Both match kinds store their entire live scoreboard in a single JSON text column:

* `pertandingan.data_pertandingan` (`database/migrations/1616170012060_pertandingan_schema.js`,
  read/written by `TandingService.js:47` / `:65-72`).
* `pertandingan_seni.data_pertandingan` (`SeniService.js:24` / `:37-44`).

`dewanJuri` is an object keyed `"1".."5"` whose values come from
`Setting` `TEMPLATE_TANDING` (tanding) or `app/DTO/pertandingan_{seni,ganda,regu}.json`
(seni) — see `TandingService.js:140-157`, `SeniService.js:46-69`.

Tanding template (as stored in `settings.setting_value`, verified from
`database/digisilat.sqlite`):

```text
{"id":12,"ronde":3,"merah":{...},"biru":{...},"kelas":{...},"pemenang":"-",
 "dewanJuri":{"1":{"nama":"","nomorJuri":1,"penilaian":[]}, ... "5":{...}},
 "nomor_partai":"1"}
```

Seni template additionally has `kategori`, `pesilat`, `nomor_pool`, `nomor_penampil`;
ganda's juri has `{nilaiHukuman:{keluar-garis,senjata-jatuh,senjata-tidak-jatuh,
senjata-diluar-arena,senjata-tidak-sesuai,w-5,w-10}, nilaiSerangBela, nilaiKemantapan,
nilaiPenghayatan}`.

### 7.2 The read-modify-write race

Every mutating handler does:

```
data = SELECT data_pertandingan WHERE id = ?         // read  (TandingService:47 / SeniService:24)
mutate data.dewanJuri[n].…                           // in-memory
UPDATE pertandingan SET data_pertandingan = JSON.stringify(data)   // full overwrite
reread -> broadcast
```

Node is single-threaded but every DB call is `await`ed, so two handlers **interleave**:

1. Juri 1 `input-skor` → read blob `B` (no points).
2. Juri 2 `input-skor` → read the *same* blob `B`.
3. Juri 1 writes `B + {1: 3}`, re-reads, broadcasts payload `P1`.
4. Juri 2 writes `B + {2: 2}` — **Juri 1's point is gone** (last-write-wins on the whole blob),
   broadcasts payload `P2`.

So N juri pressing buttons within the same event-loop slice lose scores. Additionally the
broadcasts can arrive **out of order** (`P2` after `P1`) because each handler re-reads then
emits independently; clients re-render from whichever payload lands last, so a screen can
briefly (or permanently, until the next event) show an older scoreboard than the DB.
`inputSkor`/`hapusSkor` also send `false`/`null` early-returns with **no reply**, so a client
can be left believing nothing happened.

In practice the exposure window is short (SQLite local file, one awaited `.save()`), so the
app "works", but it is not correct under simultaneous input; SQLite's own writer lock only
serialises the UPDATE, not the preceding read.

### 7.3 What each role sees

* **Juri N** receives the *full* blob on every event but renders only
  `data.dewanJuri[state.nomorJuri]` (`tanding-juri.js:45-52`, `tunggal-juri.js:31-41`,
  `ganda-juri.js:82-91`, `regu-juri.js:31-41`). It cannot see other juri's scores.
* **Dewan** renders all five (`tanding-admin.js:37-51`, `*-admin.js:11-46`).
* **Display** renders all five + per-juri votes + pemenang decorations.
* **Timer** only tracks `ronde` and the clock.
* Everyone in the room receives every payload, so the JSON blob size (which grows with the
  number of `penilaian` entries) is multiplied by `5 juri + dewan + display + timer` per point.

### 7.4 Validation gaps a rewrite must decide about

* Server never validates `nomorJuri ∈ 1..5`, `ronde ∈ 1..3`, `sudut ∈ {merah,biru}`,
  `nilai` values, or `pertandinganId` vs room (§3.3). Bad input becomes persistent state.
* `indikator` (`+`/`-`) is stored but only `nilai`'s sign is used by the client
  (`globals.js:17,23`).
* `set-diskualifikasi` is irreversible in the blob; a misclick requires manual DB reset.
* `hapus-skor` deletes only the last matching entry per `(ronde, sudut)` — pressing "Hapus"
  twice removes two entries, and there is no per-entry selection.

---

## 8. Bun rewrite risks and options

### 8.1 Can socket.io run on Bun?

* socket.io v4 needs a Node `http.Server` + `ws`. On Bun you can `import { createServer } from
  'node:http'` and attach socket.io, but you then **cannot** use `Bun.serve()` for the same
  port; you lose Bun's native HTTP/WebSocket performance and keep Node-compat `ws`. This is
  the lowest-risk path (keep protocol, keep the bundled v4.1.2 client byte-identical).
* Bun's `Bun.serve()` native WebSocket cannot speak the Engine.IO handshake/framing by itself
  — you would have to re-implement Engine.IO v4 (`EIO=4` polling handshake, `40` connect
  packet, `42["event",payload]` frames, ping/pong `2`/`3`, upgrade handshake) or accept
  polling-only. Not recommended unless the client is rewritten too.
* If upgrading socket.io, note v4.6+/4.7+ work on Bun and the client must be re-shipped; the
  current client is **4.1.2**, so a server upgrade to v4.8 is wire-compatible (same protocol
  v5) — that is the cheapest modernisation.
* The in-memory adapter binds the design to **one process**. If the rewrite wants multiple
  Bun workers / `SO_REUSEPORT`, rooms must move to `@socket.io/redis-adapter` or a pub/sub
  bus; alternatively pin a single process (current behaviour) and document it.
* SQLite: keep write serialisation. With Bun's `bun:sqlite` a synchronous transaction around
  read-modify-write is the natural fix for §7.2 (and is *faster* than the current async
  round-trip). But note: making it transactional changes the wire behaviour (broadcast order
  becomes strictly monotonic) — desirable, but it is a behavioural change to document.

### 8.2 If replacing socket.io with raw WebSocket

Every client call-site that must be touched (this is the complete list — nothing else in the
repo opens a socket):

| Call-site | Calls |
|---|---|
| `public/pertandingan/common/globals.js:125-138` | `io({query})`, `socket.on('connect')`, `socket.on('refresh')` |
| `globals.js:214-219` | `socket.emit('seni-pengumuman-skor', {pertandinganId})` |
| `modul/tanding-juri.js` | `emit koneksi-juri`(:37,66), `emit get-data-pertandingan`(:38,67), `on data-pertandingan`(:44), `on kontrol-ronde`(:56), `emit input-skor`(:77), `emit hapus-skor`(:87) |
| `modul/tanding-admin.js` | `on connect`(:33), `emit get-data-pertandingan`(:35), `on data-pertandingan`(:37), `on pengumuman-pemenang`(:52) |
| `modul/tanding-timer.js` | `on data-pertandingan`(:7), `emit get-data-pertandingan`(:13), `emit kontrol-ronde`(:31), `emit pengumuman-pemenang`(:35), `on kontrol-ronde`(:38), `emit timer-command`(:73,77,81,87,95) |
| `modul/tanding-display.js` | `emit get-data-pertandingan`(:103), `on data-pertandingan`(:107), `on kontrol-ronde`(:140), `on timer-command`(:161) |
| `modul/tunggal-juri.js` | `emit get-data-pertandingan-seni`(:16,27), `on data-pertandingan-seni`(:30), `emit input-skor-pengurangan`(:232), `emit input-skor-hukuman`(:267), `emit input-skor-kemantapan`(:313), `emit set-diskualifikasi`(:327), `emit hapus-skor-hukuman`(:337) |
| `modul/tunggal-admin.js` | `on connect`(:8), `emit get-data`(:9), `on data-pertandingan-seni`(:11) |
| `modul/tunggal-timer.js` | `emit timer-command`(:38,42,46,58,70) |
| `modul/tunggal-display.js` | `on connect`(:19), `emit get-data`(:20), `on data-pertandingan-seni`(:22), `on timer-command`(:157) |
| `modul/ganda-juri.js` | `emit get-data`(:79,155), `on data`(:81), `emit hapus-skor-hukuman-ganda`(:214), `emit input-skor-ganda`(:221), `emit input-skor-hukuman-ganda`(:229), `emit set-diskualifikasi`(:236) |
| `modul/ganda-admin.js` | `on connect`(:8), `emit get-data`(:9), `on data`(:11) |
| `modul/ganda-timer.js` | `emit timer-command`(:38,42,46,58,70) |
| `modul/ganda-display.js` | `on connect`(:13), `emit get-data`(:14), `on data`(:16), `on timer-command`(:132) |
| `modul/regu-juri.js` | `emit detilkoneksijuri`(:23), `emit get-data`(:14,27), `on data`(:30), `emit input-skor-hukuman`(:253), `emit hapus-skor-hukuman`(:300), `emit input-skor-pengurangan`(:313), `emit input-skor-kemantapan`(:321), `emit set-diskualifikasi`(:329) |
| `modul/regu-admin.js` | `on connect`(:8), `emit get-data`(:9), `on data`(:11) |
| `modul/regu-timer.js` | `emit timer-command`(:38,42,46,58,70) |
| `modul/regu-display.js` | `on connect`(:18), `emit get-data`(:19), `on data`(:21), `on timer-command`(:154) |
| `public/js/digisilat-admin.js` | `io({query})`(:448,456), `on connect`(:461), `emit refresh-pertandingan`(:609,633) |
| layouts | `socket.io.min.js` include: `layouts/pertandingan.edge:59`, `layouts/gelanggang.edge:68`, `layouts/layout.edge:176` |

If the client is replaced but the DOM must keep working, the **invariants** are:

1. Same page URLs (`/tanding/gelanggang/:g/{juri,dewan,timer,display}`,
   `/seni/pool/:p/{juri,dewan,timer,display}`) and the same `input[name="pertandingan_id"]`
   (layout `:36`) so the JS can find the match id.
2. Same hidden inputs `pertandingan_id`, `tournament_id`, `csrf` (layout `:36-38`) and
   `nomorJuri` (`tanding/juri.edge:7`).
3. Same event names and payload keys (`data-pertandingan`, `data-pertandingan-seni`,
   `kontrol-ronde` as a **bare number**, `timer-command` **verbatim echo**, `refresh` with no
   payload, `input-skor` etc.) — anything else forces touching all 19 modules.
4. Same selector vocabulary: every `js-…` class + `data-*` attribute documented in §6 must
   exist with the same value encoding (`data-sudut="merah"|"biru"`, `data-ronde="1|2|3|total"`,
   `data-juri="1".."5"`, `data-tipe`, `data-nilai`, `data-hurus`, `data-hukuman`, `data-jurus`).
5. Same `DigiSilat.*` globals (`createSocket`, `getSudutList`, `getRondeList`, `Juri`, `Nilai`,
   `State.*`, `Seni.*`) if the modules are reused as-is.
6. `refresh` must still perform a **full page reload** (`window.location.reload()`), because
   pages are gelanggang-scoped and the reload is what switches them to the new match.
7. Timer semantics: tanding count-down (`countdown:true`) with `stop` carrying no value;
   seni count-up (`countdown:false`) with `stop` carrying elapsed seconds; `mm:ss` display.

### 8.3 Behaviour worth fixing (and therefore documenting as a decision)

* `refresh-pertandingan`: match on exact room name (`tanding-<id>`, `tunggal-<id>`, …) or add a
  `gelanggang-N` room; never iterate raw socket-id rooms. Today the substring match reloads
  unrelated screens (§3.2).
* Broadcast using `data.pertandinganId`, and authorise the socket for that match.
* Serialise score mutations per match (queue / transaction / optimistic version `ronde+seq`) so
  the JSON blob cannot lose writes and broadcasts are monotonic.
* Re-fetch on `connect` for **all** pages (currently only dewan/display).
* Validate `nomorJuri`, `ronde`, `sudut`, `nilai`, `kategoriNilai`, `kategori`.
* Track `disimpan`/clock state server-side if timer reloads must be survivable.
* Remove the dead events (`koneksi*`, `pengumuman-pemenang`, `detilkoneksijuri`) and the
  orphan modules (`setup.js`, `*-kontrol.js`) at cut-over, or they will look like contract.

---

## 9. Machine-readable event contract

```json
{
  "transport": {
    "library": "socket.io",
    "server_version": "4.1.2",
    "client_version": "4.1.2",
    "protocol": "socket.io v5 / engine.io v4 (EIO=4)",
    "path": "/socket.io",
    "transports": ["polling", "websocket"],
    "handshake_query": {
      "type": "string: tanding|tunggal|ganda|regu|seni",
      "pertandinganId": "stringified number",
      "name": "ignored by server"
    },
    "room": "<type>-<pertandinganId>",
    "auth": "none",
    "cors": "none configured (same-origin only)",
    "adapter": "in-memory, single process"
  },
  "events": [
    {"event": "get-data-pertandingan", "direction": "C->S", "room": "sender's room", "payload": {"pertandinganId": "string|number"}, "emitters": ["tanding-juri.js:38,67", "tanding-admin.js:35", "tanding-timer.js:13", "tanding-display.js:103"], "consumers": [], "side_effect": "none (read TandingService.getPertandinganData)"},
    {"event": "data-pertandingan", "direction": "S->C", "room": "sender's room", "payload": "TandingPayload", "emitters": ["start/socket.js:20,28,36"], "consumers": ["tanding-juri.js:44", "tanding-admin.js:37", "tanding-timer.js:7", "tanding-display.js:107"], "side_effect": "none"},
    {"event": "input-skor", "direction": "C->S", "room": "sender's room", "payload": {"pertandinganId": "string|number", "nomorJuri": "number|string", "nilai": {"sudut": "merah|biru", "ronde": "1|2|3", "indikator": "+|-", "nilai": "number", "nilaiString": "number|string"}}, "emitters": ["tanding-juri.js:77"], "consumers": [], "side_effect": "pertandingan.data_pertandingan.dewanJuri[n].penilaian.push(nilai); full JSON rewrite; broadcast data-pertandingan"},
    {"event": "hapus-skor", "direction": "C->S", "room": "sender's room", "payload": {"pertandinganId": "string|number", "nomorJuri": "number|string", "ronde": "number", "sudut": "merah|biru"}, "emitters": ["tanding-juri.js:87"], "consumers": [], "side_effect": "splice last matching penilaian entry (if any); save; broadcast data-pertandingan"},
    {"event": "kontrol-ronde", "direction": "C->S", "room": "sender's room", "payload": {"pertandinganId": "string|number", "ronde": "number"}, "emitters": ["tanding-timer.js:31"], "consumers": [], "side_effect": "clamp 1..3; data_pertandingan.ronde = ronde; save"},
    {"event": "kontrol-ronde", "direction": "S->C", "room": "sender's room", "payload": "number (1..3)", "emitters": ["start/socket.js:42"], "consumers": ["tanding-juri.js:56", "tanding-timer.js:38", "tanding-display.js:140"], "side_effect": "none"},
    {"event": "timer-command", "direction": "C->S", "room": "sender's room", "payload": {"command": "start|stop|reset|set", "countdown": "number (required for set; required for stop on seni, absent on tanding)"}, "emitters": ["tanding-timer.js:73,77,81,87,95", "tunggal-timer.js:38,42,46,58,70", "ganda-timer.js:38,42,46,58,70", "regu-timer.js:38,42,46,58,70"], "consumers": [], "side_effect": "none"},
    {"event": "timer-command", "direction": "S->C", "room": "sender's room", "payload": "verbatim echo of the received object", "emitters": ["start/socket.js:46"], "consumers": ["tanding-display.js:161", "tunggal-display.js:157", "ganda-display.js:132", "regu-display.js:154"], "side_effect": "none; no persistence"},
    {"event": "get-data-pertandingan-seni", "direction": "C->S", "room": "sender's room", "payload": {"pertandinganId": "string|number"}, "emitters": ["tunggal-juri.js:16,27", "ganda-juri.js:79,155", "regu-juri.js:14,27", "tunggal-admin.js:9", "ganda-admin.js:9", "regu-admin.js:9", "tunggal-display.js:20", "ganda-display.js:14", "regu-display.js:19"], "consumers": [], "side_effect": "none (read SeniService.getPertandinganData)"},
    {"event": "data-pertandingan-seni", "direction": "S->C", "room": "sender's room", "payload": "SeniPayload", "emitters": ["start/socket.js:54,66,74,82,90,98,104,115,123,131"], "consumers": ["*-juri.js", "*-admin.js", "*-display.js"], "side_effect": "none"},
    {"event": "input-skor-pengurangan", "direction": "C->S", "room": "sender's room", "payload": {"pertandinganId": "string|number", "nomorJuri": "number|string", "nilai": {"nomorJurus": "number|string", "nilai": -1}}, "emitters": ["tunggal-juri.js:232", "regu-juri.js:313"], "consumers": [], "side_effect": "if getNilaiJurus<1 -> no-op; else push dewanJuri[n].pengurangan; save"},
    {"event": "input-skor-kemantapan", "direction": "C->S", "room": "sender's room", "payload": {"pertandinganId": "string|number", "nomorJuri": "number|string", "nilai": "number"}, "emitters": ["tunggal-juri.js:313", "regu-juri.js:321"], "consumers": [], "side_effect": "set dewanJuri[n].kemantapan = nilai; save"},
    {"event": "input-skor-hukuman", "direction": "C->S", "room": "sender's room", "payload": {"pertandinganId": "string|number", "nomorJuri": "number|string", "hukuman": {"kategori": "keluar-garis|salah-pakaian|mengeluarkan-suara|senjata-lepas|w-5|w-10", "nilai": -5}}, "emitters": ["tunggal-juri.js:267", "regu-juri.js:253"], "consumers": [], "side_effect": "push dewanJuri[n].hukuman; save"},
    {"event": "hapus-skor-hukuman", "direction": "C->S", "room": "sender's room", "payload": {"pertandinganId": "string|number", "nomorJuri": "number|string"}, "emitters": ["tunggal-juri.js:337", "regu-juri.js:300"], "consumers": [], "side_effect": "dewanJuri[n].hukuman = []; save"},
    {"event": "set-diskualifikasi", "direction": "C->S", "room": "sender's room", "payload": {"pertandinganId": "string|number", "nomorJuri": "number|string"}, "emitters": ["tunggal-juri.js:327", "ganda-juri.js:236", "regu-juri.js:329"], "consumers": [], "side_effect": "dewanJuri[n].diskualifikasi = true; save"},
    {"event": "input-skor-ganda", "direction": "C->S", "room": "sender's room", "payload": {"pertandinganId": "string|number", "nomorJuri": "number", "nilai": "number", "kategoriNilai": "teknik-serang-bela|kekompakan|penghayatan|no-state"}, "emitters": ["ganda-juri.js:221"], "consumers": [], "side_effect": "map to nilaiSerangBela|nilaiKemantapan|nilaiPenghayatan (no-state ignored); save"},
    {"event": "input-skor-hukuman-ganda", "direction": "C->S", "room": "sender's room", "payload": {"pertandinganId": "string|number", "nomorJuri": "number|string", "kategori": "keluar-garis|senjata-jatuh|senjata-tidak-jatuh|senjata-diluar-arena|senjata-tidak-sesuai|w-5|w-10"}, "emitters": ["ganda-juri.js:229"], "consumers": [], "side_effect": "nilaiHukuman[kategori] += 1; save (errors swallowed)"},
    {"event": "hapus-skor-hukuman-ganda", "direction": "C->S", "room": "sender's room", "payload": {"pertandinganId": "string|number", "nomorJuri": "number|string"}, "emitters": ["ganda-juri.js:214"], "consumers": [], "side_effect": "all nilaiHukuman counters = 0; save"},
    {"event": "seni-pengumuman-skor", "direction": "C->S", "room": "sender's room", "payload": {"pertandinganId": "string|number"}, "emitters": ["globals.js:217 (button .js-seni-pengumuman-skor)"], "consumers": [], "side_effect": "compute skor_akhir from query.type; write data_pertandingan.skor_akhir + pertandingan_seni.skor_akhir + tanggal_pertandingan"},
    {"event": "refresh-pertandingan", "direction": "C->S", "room": "any (server iterates adapter.rooms)", "payload": "bare id number|string (previous active pertandingan id)", "emitters": ["digisilat-admin.js:609,633"], "consumers": [], "side_effect": "none; fans out `refresh` to every room whose name contains the id"},
    {"event": "refresh", "direction": "S->C", "room": "substring-matched rooms", "payload": "none", "emitters": ["start/socket.js:154"], "consumers": ["globals.js:129"], "side_effect": "window.location.reload()"},
    {"event": "pengumuman-pemenang", "direction": "C->S", "room": "sender's room", "payload": "string sudut (\"Merah\"|\"Biru\")", "emitters": ["tanding-timer.js:35 (dead button)"], "consumers": ["tanding-admin.js:52 (never fires)"], "side_effect": "none — NO server handler"}
  ],
  "payloads": {
    "TandingPayload": {
      "id": "number",
      "ronde": "number 1..3",
      "merah": "Pesilat|null",
      "biru": "Pesilat|null",
      "kelas": {"id": "number", "nama": "string", "tournament_id": "number"},
      "nomor_partai": "string",
      "dewanJuri": {"<1..5>": {"nama": "string", "nomorJuri": "number", "penilaian": ["Nilai"]}},
      "pemenang": "\"MERAH\"|\"BIRU\"|\"-\" (optional)",
      "alasan_kemenangan": "string (optional)",
      "skor_merah": "number (optional)",
      "skor_biru": "number (optional)",
      "updated_at": "string (optional)",
      "hasil_seri": [{"nomor_juri": "string", "pemenang": "merah|biru"}] 
    },
    "SeniPayload": {
      "id": "number",
      "kategori": "object",
      "pesilat": "object",
      "dewanJuri": {"<1..5>": "JuriSeni|JuriGanda"},
      "nomor_pool": "string",
      "nomor_penampil": "string",
      "tanggal_pertandingan": "string (optional)",
      "skor_akhir": {"juriTeratas": "juri object", "juriTerendah": "juri object", "totalNilai": "number", "nilaiTeratas": "number", "nilaiTerendah": "number"}
    },
    "JuriSeni": {"nama": "string", "nomorJuri": "number", "daftarNilai": [{"nomorJurus": "number", "jumlahNilai": "number"}], "pengurangan": [{"nomorJurus": "number|string", "nilai": -1}], "hukuman": [{"kategori": "string", "nilai": "-5|-10"}], "kemantapan": "number", "diskualifikasi": "true (optional)"},
    "JuriGanda": {"nama": "string", "nomorJuri": "number", "nilaiHukuman": {"keluar-garis": "number", "senjata-jatuh": "number", "senjata-tidak-jatuh": "number", "senjata-diluar-arena": "number", "senjata-tidak-sesuai": "number", "w-5": "number", "w-10": "number"}, "nilaiSerangBela": "number", "nilaiKemantapan": "number", "nilaiPenghayatan": "number", "diskualifikasi": "true (optional)"}
  }
}
```

---

## 10. Quick reference — every event name (exhaustive)

C→S: `get-data-pertandingan`, `input-skor`, `hapus-skor`, `kontrol-ronde`, `timer-command`,
`get-data-pertandingan-seni`, `input-skor-pengurangan`, `input-skor-kemantapan`,
`input-skor-hukuman`, `hapus-skor-hukuman`, `set-diskualifikasi`, `input-skor-ganda`,
`input-skor-hukuman-ganda`, `hapus-skor-hukuman-ganda`, `seni-pengumuman-skor`,
`refresh-pertandingan` — plus **dead** `koneksi`, `koneksi-juri`, `detilkoneksijuri`,
`pengumuman-pemenang`, `get-data-turnamen`, `simpan-data-turnamen`, `pengumuman`,
`refreshTunggal`, `refreshGanda`, `refreshRegu`.

S→C: `data-pertandingan`, `data-pertandingan-seni`, `kontrol-ronde`, `timer-command`,
`refresh` — plus **never received** `pengumuman-pemenang`, `doRefreshTunggal`,
`doRefreshGanda`, `doRefreshRegu`, `data-turnamen`.

Exact query keys: **`type`**, **`pertandinganId`**, `name` (ignored).
Exact room template: **`` `${query.type}-${query.pertandinganId}` ``**.
