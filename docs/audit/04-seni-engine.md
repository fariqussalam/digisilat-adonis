# 04 — Seni Engine Audit (Tunggal / Ganda / Regu)

Repository: `/home/agent/digisilat-adonis`, branch `rewrite` @ `5ab40492d5ef7c9551fb181b688b2f6f6cd3187e` (2022-06-09).
Runtime: AdonisJS 4.1 (`@adonisjs/framework ^5.0.9`, `@adonisjs/lucid ^6.1.3`, Edge `edge.js 1.1.4`, Socket.IO 4).
DB snapshot: `database/digisilat.sqlite` — 3 `pertandingan_seni`, 6 `pesilat_seni`, 14 `kategori_seni`, 0 `anggota_seni`, 12 `peserta_undian`, 5 `undian`.
Read-only source audit + SQL inspection; the score arithmetic in §3.5/§9.6 was executed verbatim against the service logic.

Read in full: `app/Services/SeniService.js`, `SeniController.js`, `JadwalSeniController.js`, `KategoriController.js`, `KategoriService.js`, `Enums/{SeniHalaman,KategoriType}.js`, `DTO/{SeniInterface,pertandingan_seni,pertandingan_ganda,pertandingan_regu}`, all `resources/views/seni/**`, `jadwal/seni.edge`, `undian/seni.edge`, `kategori/{create,edit}_seni.edge`; plus supporting `PertandinganService`, `PesilatService`, `UndianService`, `RekapService`, migrations, `start/socket.js`, page JS and `public/js/digisilat-admin.js`.

## 0. Executive summary

Seni is a **single-performance, 5-jury, manually published** engine. One `pertandingan_seni` row = one performing unit (tunggal/ganda/regu); it is assigned to a pool and performer number by hand. `undian` shuffles units and assigns draw numbers. There are no brackets, rounds, opponents, winner fields, or automatic ranking. The only competitive output is `pertandingan_seni.skor_akhir`, a **string column** written when the dewan presses "Pengumuman Skor".

Scoring is integer-only. Tunggal/regu use 14/12 hard-coded *jurus* values (base sum 100 each) plus `kemantapan` minus `hukuman`; ganda uses three components (`nilaiSerangBela`, `nilaiKemantapan`, `nilaiPenghayatan`) minus weighted penalties. All use exactly 5 jurors keyed `"1".."5"`; the published total is the **sum of the 3 middle juror totals** (drop one highest and one lowest), with no averaging and no rounding.

Highest-risk facts for the rewrite:

1. `getTipeSeni` has a comma-operator bug (`PertandinganService.js:390,392`) that falls back to `"ganda"` for any non-`Tunggal` name unless `jenis` is exact uppercase.
2. `diskualifikasi` is **JSON-only per juror**; it never reaches `pertandingan_seni.diskualifikasi`, never sets `SELESAI`, and is **not excluded** from scoring.
3. `seni-pengumuman-skor` derives the formula from the socket handshake `query.type` (`start/socket.js:102`), not the DB category.
4. Rekap medali seni is **not implemented**: `JadwalTandingController.rekapSeni` renders the non-existent `rekap.rekap-medali-seni` (`:183-191`); no seni ranking/medal aggregation exists.
5. Teams are not modelled: `anggota_seni` is never written/read; `pesilat_seni.nama` is one label; no member count, duplicate-member, or kontingen-quota validation.
6. The only seeded `BERJALAN` row has `data_pertandingan = '{}'`, which `isBlank()` does not treat as blank, so it can never initialise and cannot be scored (§9).

## 1. Entities, formation and validation

### 1.1 Tables

| Table | Definition | Key columns / notes |
|---|---|---|
| `kategori_seni` | `database/migrations/1615670824786_kategori_seni_schema.js:8-14`; `jenis` added `1624632403415_add_jenis_seni_schema.js:7-11` | `id`, `nama` notNullable, `tournament_id` FK CASCADE, `jenis` string nullable. No enum/CHECK/default. The add-jenis `down()` drops from wrong table `add_jenis_senis` (`:13-16`) — rollback broken. |
| `pesilat_seni` | `1615670900585_pesilat_seni_schema.js:8-15`; `nama` added `1615793726380_add_peserta_seni_schema.js:8-11` | `id`, `kategori_seni_id`, `kontingen_id`, `tournament_id` FK CASCADE, `nama` nullable. One row = one performing unit, not one person. No unique `(tournament, kategori, nama)`. |
| `anggota_seni` | `1615672715293_anggota_seni_schema.js:8-13` | `id`, `nama` notNullable, `pesilat_seni_id`. **Never inserted/read** outside model/migration (repo grep). |
| `undian` | `1615817213762_undian_schema.js:8-16` | `type`, `tournament_id`, `kelas_id`, `kategori_seni_id`, `draw_count` (default 0). `is_locked` is added by `1624810777842_kunci_undian_schema.js:8-10`, but that migration is **absent from the seeded DB**. |
| `peserta_undian` | `1615817232746_peserta_undian_schema.js:8-15` | `undian_id`, `pesilat_id`, `pesilat_seni_id`, `nomor_undian` notNullable. No uniqueness on `(undian_id, nomor_undian)` or `(undian_id, pesilat_seni_id)`. |
| `pertandingan_seni` | `1620995291202_pertandingan_seni_schema.js:8-22` | `tanggal_pertandingan` datetime, `skor_akhir` **string**, `diskualifikasi` bool default false, `status`, `tournament_id`, `kategori_id`, `data_pertandingan` text, `nomor_pool` int, `peserta_undian_id`, `nomor_penampil` **string**, `pesilat_seni_id`. No winner/rank/round columns, no uniqueness constraints. |
| `tournament` add | `1620997650597_add_jadwal_seni_schema.js:8-12` | `jadwal_seni_generated` bool default 0, `jumlah_pool` int. `jumlah_pool` is the only pool configuration; there is no pool table. |

`kategori_seni.jenis` values seen in the seed and in the only UI form are exactly `TUNGGAL`, `GANDA`, `REGU` (`resources/views/kategori/create_seni.edge:25-29`); **there is no `BEREGU` value** and no validation against these three. The 14th seed category (id 16) has `jenis=NULL`.

### 1.2 Models (thin; relations almost unused)

`KategoriSeni.js:6-12` (belongsTo tournament); `PesilatSeni.js:6-19` (`anggota()` hasMany, `tournament()` belongsTo, and **`kontingen()` uses `hasOne` at `:16-18`** although the FK is on `pesilat_seni`; unused); `AnggotaSeni.js:6-13`; `PertandinganSeni.js:6-10`, `Undian.js:6-10`, `PesertaUndian.js:6-10` (table only, no relations). `DTO/SeniInterface.js:1-13` defines `id/pool/nomor_penampil/pesilat/kategori_seni/dewanJuri/is_diskualifikasi` but is never imported — dead.

### 1.3 Creating a participant unit

Single registration — `PesertaController.js:81-88` (`nama`, `kontingen`, `kategoriSeni`, `tournament_id → PesilatSeni.save()`); service equivalent `PesilatService.createPesilatSeni` (`:97-104`, `kategori_id → kategori_seni_id`).

Mass registration — `PesertaController.createSeniGroup` (`:240-251`) renders `peserta.create-group-seni`; `saveSeniGroup` (`:253-284`):

```js
const form = request.only(['kontingen', 'nama', 'kategori'])
const kategoriParams = form.kategori, namaParams = form.nama
_.each(namaParams, (nama, idx) => {
  if (kategoriParams[idx] != null) pesertaList.push({ nama, kategori_id: kategoriParams[idx] })
})
_.each(pesertaList, async (p) => { await createPesilatSeni({...}) })  // not awaited
response.route('PesertaController.seni')
```

The form (`resources/views/peserta/create-group-seni.edge:22-42`) repeats `nama`/`kategori`; appended rows come from `partials/mustache.edge:19-35` via `public/js/digisilat-admin.js:833-838`. Consequences:

- If only the base row is submitted, `form.nama` is a **string**; `_.each` iterates characters, so a one-row bulk submit creates one participant whose `nama` is the first character (and `kategori_id` the category id's first character).
- Empty appended category selects post `kategori=""`; the check is only `!= null`, so invalid category rows are created.
- Inserts are **not awaited**; the redirect can complete before writes finish.
- Rows are **not grouped** into ganda pairs or regu teams; each row becomes an independent `pesilat_seni` and later an independent `pertandingan_seni`.

### 1.4 Draw (`undian`) — `UndianService.js:53-82`

```text
pesilatList = PesilatSeni.where(kategori_seni_id, tournament_id)
shuffleArray(pesilatList)                 # Durstenfeld + Math.random (:107-114)
undian = Undian.findOrCreate({kategori_seni_id, tournament_id})
undian.type = 'seni'; undian.draw_count = prev ? prev+1 : 1; save()
for i, p in pesilatList:
  pu = PesertaUndian.where({undian_id, pesilat_seni_id}).first() or new
  pu.nomor_undian = i + 1; pu.save()
```

- Uniform random, not seeded/reproducible; only `draw_count` records redraws.
- Existing `peserta_undian` rows are reused/renumbered but **stale rows are not deleted**. Redraw after deletion can duplicate `nomor_undian` (old `1,2`; delete #1; remaining gets `1`; stale keeps `1`).
- `UndianController.seni` (`:69-134`) reads `undian.is_locked` (`:27,42`); `kunciUndian` writes it (`:201-208`). On the seeded DB the column does not exist, so the lock UI never activates; `generateJadwalSeni` does not check it anyway. Redraw is not blocked after jadwal generation.

### 1.5 Pair/team validation — actual state

| Rule | Implemented | Evidence |
|---|---|---|
| tunggal = 1 member | No | one `nama` on `pesilat_seni`; no member count |
| ganda = 2 members | No | `anggota_seni` unused |
| regu = 3 members | No | same |
| members distinct within team | No | no member rows |
| person cannot appear in two teams | No | no person identity link |
| one team per kontingen per category / quota | No | only `kontingen_id` FK; unlimited rows |
| `jenis` agrees with member count | No | `jenis` is a free form value (`kategori/create_seni.edge:25-29`) |
| pool participant limits | No | manual pool assignment, duplicate performer numbers allowed |

`PesilatSeni.nama` is the **display label of the unit**; for ganda/regu the app expects a team label in one string (seed: "Farizi Hamada"). There is no UI or service to enter two/three member names (the `anggota_seni` table is orphaned). Kontingen rules are only the FK plus display resolution (`PertandinganService.js:119-125`) and the form's `Kontingen.find` (`PesertaController.js:256-260`, which redirects without returning on failure).

### 1.6 ER as used

```text
tournament 1─* kategori_seni 1─* pesilat_seni *─1 kontingen
                    │                  └─(orphan) 1─* anggota_seni [never used]
                    └─1 undian(type='seni') 1─* peserta_undian 1─1 pertandingan_seni
                                                        (kategori_id, tournament_id, data_pertandingan JSON)
```

## 2. Pool scheduling

### 2.1 `generate-jadwal-seni` — `JadwalSeniController.js:18-69`

`GET pertandingan/generate-jadwal-seni` (`start/routes.js:102`) — a **GET with side effects**.

```text
if tournament.jadwal_seni_generated: return route('/')                 # :21-23
undianList = Undian.where({tournament_id, type:'seni'})                # :25-31
try:
  for undian of undianList:                                            # :38
    kategori = KategoriSeni.findOrFail(undian.kategori_seni_id)        # :39-41
    for pu of PesertaUndian.where({undian_id: undian.id}):             # :42-47
      p = new PertandinganSeni()
      p.status='BELUM_DIMULAI'; p.tournament_id; p.kategori_id=kategori.id
      p.peserta_undian_id=pu.id
      p.nomor_penampil = pu.nomor_undian                               # :53
      p.pesilat_seni_id = pu.pesilat_seni_id                           # :54
      p.save()
  tournament.jadwal_seni_generated = true                              # :61-63
catch: return route('TournamentController.index')                      # :64-66
return route('JadwalSeniController.jadwalSeni')                        # :68
```

- **No pool assignment.** `nomor_pool` stays NULL; only the performer number is seeded from the draw.
- **No transaction.** A failure mid-way leaves rows created; `jadwal_seni_generated` stays false, so retry creates **duplicates**. There is no reset/regenerate path in this controller.
- One match per `peserta_undian`; stale draw rows produce matches for deleted/renumbered participants.
- `nomor_penampil` is the integer `nomor_undian` stored into `varchar` — plain `"1"`, `"2"`, no padding.
- The guard is only the boolean flag (no DB uniqueness), and the GET has no CSRF.

### 2.2 `jadwalSeni` and `poolMap` — `:71-98`

```js
const pertandinganList = getPertandinganSeniList({kategori}, tournament_id)
const jumlah_pool = request.activeTournament.jumlah_pool
const poolMap = {}
if (jumlah_pool > 0) for (let i=1; i<=jumlah_pool; i++)
  poolMap[i] = _.where(pertandinganList, {nomor_pool: i})
```

- `nomor_pool` from SQLite is an integer, so `_.where` strict equality matches.
- If `jumlah_pool` is NULL/0, `poolMap` is `{}`; the view only shows "Setup Pool" (`jadwal/seni.edge:149-175`), and already-assigned matches are invisible in pool sections.
- The view loops `range(activeTournament.jumlah_pool)` (`jadwal/seni.edge:97`) and displays `$loop.index + 1` (`:99`). Edge 1.1.4 `range(n)` = lodash `_.range(0,n)`, so it renders n pools **by accident**; a “fixed” `range(1,n)` would shift numbers.
- Category filter: `kategori` select posts `kategori`; query adds `kategori_id` unless `"all"/null/''` (`PertandinganService.js:91-98`). The view's `selected` test uses `kelas` (`jadwal/seni.edge:23`), which is never passed (cosmetic bug).
- Tables show status and raw `skor_akhir` or `-` (`:57-58`, `:131-132`).

### 2.3 Mutations

`updatePool` (`:100-111`): rejects falsy `jumlah_pool`; saves the raw request value (form gives `"1".."4"`, `jadwal/seni.edge:159-164`). No integer cast, whitelist/bounds. Changing it does **not** clear existing `nomor_pool`; lowering 4→2 leaves matches at pools 3/4 invisible in the pool UI but still in full lists and prints (`not_null`).

`updatePartaiSeni` (`:113-121`): sets `nomor_pool` and `nomor_penampil` from POST. No bounds check (`1..jumlah_pool`), no uniqueness for performer number, no status check, no transaction. UI dialog (`public/js/digisilat-admin.js:535-610`) sends free-text performer and a pool option.

`resetPool` (`:123-131`): `jumlah_pool=0`, `nomor_pool=NULL` for the tournament. Does **not** reset `nomor_penampil`, `status`, `data_pertandingan`, or `skor_akhir`.

`resetNomorPenampil` (`:134-140`): nulls `nomor_penampil` only; leaves pools, status, scores.

### 2.4 `nomor_penampil` format/ordering

Assigned from integer draw number; manual edits accept arbitrary text. Sorting uses `_.sortBy(...,'nomor_penampil')` **before** `_.sortBy(...,'kategori_id')` (`JadwalSeniController.js:159-160,192-194,235-236`); underscore is stable, so primary key is `kategori_id` and secondary is the **string** performer number → `"10"` before `"2"`. This affects all DOCX/print output and `lihatJadwal`. `cetakSemuaJadwal` groups by `nomor_pool` then iterates `_.keys(poolMap)` (`:196-206`), giving lexical pool order (`1,10,2`) for ≥10 pools (UI only offers 1–4, latent). No uniqueness → duplicate "Penampil 1" is possible (the seed does exactly that).

### 2.5 Printing/viewing

- `cetakJadwal` (`:142-172`): pool + optional category filter; maps `{id,kategori,kontingen,nomor_penampil,pesilat,kategori_id}`; sorts as above; renders `templates/template-pool-list.docx` as attachment.
- `cetakSemuaJadwal` (`:174-217`): `nomor_pool:"not_null"` → `whereNotNull("nomor_pool")` (`PertandinganService.js:103-104`); groups to `pool:[{idx,nomor_pool,pertandinganList}]`.
- `lihatJadwal` (`:219-242`): HTML `seni.jadwal`; same mapping/sorting. The view prints the already-mapped strings (`seni/jadwal.edge:19-22`).

### 2.6 Edge-case checklist

1. Partial generation on error; retry duplicates rows.
2. Matches generated for stale draw rows.
3. `jumlah_pool` changes leave out-of-range pools hidden but printable.
4. `resetPool`/`resetNomorPenampil` are partial and do not clear scores/status.
5. Duplicate/lexicographic performer numbers.
6. No auto-distribution: `jumlah_pool` is purely a manual grouping.
7. `updatePool` accepts any truthy string; `"0"` would pass.
8. `SeniController.pool` (`:15-28`) has no empty/404 guard.

## 3. Scoring model

### 3.1 Initial `data_pertandingan`

`SeniService.getInitDataPertandinganSeni` (`:46-69`):

```text
tipe = getTipeSeni(pertandingan.kategori_id)
init = template_tunggal | template_ganda | template_regu           # :49-51
master = getMasterDataPertandinganSeni(pertandingan.toJSON())       # :53
master.dewanJuri = init.dewanJuri                                   # :54
if tipe=='tunggal': each juri.daftarNilai = nilaiTunggalTemplate()  # :56-60
if tipe=='regu':    each juri.daftarNilai = nilaiReguTemplate()     # :62-66
return master
```

Master keys (`PertandinganService.js:342-363`): `id`, `nomor_pool`, `nomor_penampil`, `pesilat`, `kategori`, `tanggal_pertandingan`, `skor_akhir` (initialised `""` at `:350` but overwritten by DB value at `:359`; seeded rows are NULL), `diskualifikasi` (DB value), plus `dewanJuri`. The templates' top-level `nomor_pool`/`nomor_penampil` are **not copied** (dead DTO fields).

`getTipeSeni` (`PertandinganService.js:384-401`):

```js
if (s.include(nama,'tunggal')) tipeSeni='tunggal'
else if (s.include(nama), 'ganda') tipeSeni='ganda'   // comma operator: always truthy
else if (s.include(nama), 'regu') tipeSeni='regu'     // unreachable
if (kategori.jenis == 'TUNGGAL') tipeSeni='tunggal'
else if (kategori.jenis == 'GANDA') tipeSeni='ganda'
else if (kategori.jenis == 'REGU') tipeSeni='regu'
```

So exact-uppercase `jenis` is authoritative; with NULL `jenis`, a name containing "tunggal" → tunggal and **everything else → ganda** (including "Regu Putra"); lowercase/`BEREGU` is ignored. If `tipeSeni` ends up `undefined`, `init_data` is undefined and `:54` throws.

Templates (`app/DTO/*.json`):

- tunggal/regu: `dewanJuri` keys `"1".."5"`, each `{nama:"", nomorJuri:N, daftarNilai:[], pengurangan:[], hukuman:[], kemantapan:0}`.
- ganda: each `{nama:"", nomorJuri:N, nilaiHukuman:{keluar-garis, senjata-jatuh, senjata-tidak-jatuh, senjata-diluar-arena, senjata-tidak-sesuai, "w-5", "w-10"}, nilaiSerangBela, nilaiKemantapan, nilaiPenghayatan}` all zero.
- `nilaiTunggalTemplate` (`SeniService.js:71-83`): `[7,6,5,7,6,8,11,7,6,12,6,5,5,9]` (14 jurus, sum **100**). `nilaiReguTemplate` (`:85-97`): `[9,9,10,9,7,8,9,11,9,4,8,7]` (12 jurus, sum **100**). The client duplicates the tunggal array for regu too (`regu-juri.js:123-132`), but server data overrides the display.

### 3.2 Tunggal/regu formula (`SeniService.js:252-288`)

```text
base(jurus)        = daftarNilai[jurus].jumlahNilai
pengurangan(jurus) = sum(p.nilai where p.nomorJurus == jurus)   # -1 per click
nilaiJurus(jurus)  = base + pengurangan
nilaiKebenaran     = sum(nilaiJurus over all daftarNilai)
nilaiHukuman       = sum(h.nilai)                                # negative: -5/-10
totalJuri          = nilaiKebenaran + nilaiHukuman + kemantapan
```

| Event | Method | Effect |
|---|---|---|
| `input-skor-pengurangan` | `inputSkorPengurangan:99-106` | If current jurus value `< 1`, **returns false without saving** (`:102`); else pushes `{nomorJurus,nilai:-1}` and saves whole JSON. |
| `input-skor-kemantapan` | `inputSkorKemantapan:108-112` | Sets `kemantapan = nilai`; no 50–60 validation. |
| `input-skor-hukuman` | `inputSkorHukuman:114-118` | Pushes client `{kategori,nilai}`; no validation. |
| `hapus-skor-hukuman` | `hapusSkorHukuman:120-124` | Clears `hukuman=[]` (all categories) for that juror. |
| `set-diskualifikasi` | `setDiskualifikasi:126-130` | Sets `dewanJuri[n].diskualifikasi=true` in JSON only. |

Client penalty object (`tunggal-juri.js:139-143`, `regu-juri.js:139-143`): `w-10 → -10`, everything else `→ -5`. UI categories: `keluar-garis`, `salah-pakaian`, `mengeluarkan-suara`, `senjata-lepas`, `w-5`, `w-10` (`tunggal/juri.edge:269-315`). Client guard allows one `salah-pakaian` and one time penalty; the server enforces neither.

### 3.3 Ganda formula (`SeniService.js:328-363`)

```text
hitungNilaiHukuman(nilaiHukuman):
  for (jumlah, nama): nilai = (nama === "w-10") ? 10 : 5; total += jumlah*nilai
totalJuri = nilaiSerangBela + nilaiKemantapan + nilaiPenghayatan - hitungNilaiHukuman(...)
```

- Every non-`w-10` key costs 5, including `w-5` and unknown keys; `w-10` costs 10. No cap.
- `inputSkorGanda:293-304` maps `'teknik-serang-bela'→nilaiSerangBela`, `'kekompakan'→nilaiKemantapan`, `'penghayatan'→nilaiPenghayatan`; unknown category silently ignored but saved.
- `inputSkorHukumanGanda:306-314`: `nilaiHukuman[kategori] += 1` in try/catch; unknown key → `NaN` → JSON `null`; invalid juror logs and continues.
- `hapusHukumanGanda:316-326`: zeroes every key.
- UI categories (`ganda/dewan.edge:130-138`): the five weapon/line keys plus `w-5`, `w-10`.
- Display penalty total is negative even though JSON stores positive counts: ganda admin/display build the string with `if (total === 0) return 0; else return "-" + total.toString()` (`ganda-admin.js:53-57`, `ganda-display.js:47-51`), and the juri page renders `-1 * getTotalNilaiHukuman(juri)` (`ganda-juri.js:113`). (`JuriGanda.totalNilaiHukuman` at `:44-48` returns the same `-` string but is unused.)
- Ganda UI does **not** block a second time penalty (`ganda-juri.js:164-175`); `ganda-juri.js` has a local typo `niaiKemantapan` (`:34,51,193`) but the server field is `nilaiKemantapan`.

### 3.4 Five jurors, fixed

All templates, loops, tables and modals are hard-coded to 5 (`getJuriMax:195-209`, `getJuriMin:211-228`, `getSkorSeni:235-237`, `getSkorGanda:333-335`; views have 5 columns; modal offers 1–5, e.g. `tunggal/juri.edge:421-427`). No setting/table column. Missing `dewanJuri["3"]` throws in `getTotalNilai`; a 6th juror is ignored.

### 3.5 Aggregation: drop one high and one low, no average

`getSkorSeni:230-250` and `getSkorGanda:328-348`:

```text
max = getJuriMax(dewanJuri)              # max total; first index wins ties
min = getJuriMin(max, dewanJuri)         # min total excluding the object whose nomorJuri == max.nomorJuri
total = sum(totalJuri[1..5]) - total(max) - total(min)
return {juriTeratas:max, juriTerendah:min, totalNilai:total,
        nilaiTeratas:total(max), nilaiTerendah:total(min)}
```

- Max is the **lowest-numbered** juror with the max total; min is the lowest-numbered non-excluded juror with the global min total.
- Only **one** max and **one** min are dropped. Tied max/min values remain in the total.
- All equal: max=J1, min=J2 (J1 excluded), total = 5T−T−T = 3T.
- **No division, mean, rounding, `toFixed`, or `Math.round`** anywhere in seni code/modules. The published value is the raw sum of three retained juror totals.

Executed example (tunggal): J1=100−5+55=150; J2=100−1+55=154; J3=100+52=152; J4=100−2+56=154; J5=100−10+54=144. max=J2 (first of the 154s), min=J5. `total = 754−154−144 = 456`; `nilaiTeratas=154`, `nilaiTerendah=144`. Note J4's tied 154 is **not** dropped.

Ganda example: J1=30+25+20−(5+10)=60; J2=32+26+21=79; J3=31+25+20−5=71; J4=30+24+22−10=66; J5=33+27+22=82. `total = 358−82−60 = 216`.

A blank card publishes **300** (tunggal/regu: 5×100 → 3×100) or **0** (ganda). No completeness check.

### 3.6 `setPengumumanSkor` (`:132-186`)

Socket `seni-pengumuman-skor` (`start/socket.js:101-105`) calls `setPengumumanSkor(id, query.type)`; `query.type` is the handshake type (`socket.js:11-12`) `tunggal|ganda|regu`. Dispatch (`:132-141`) picks the branch; each branch (`:143-156`, `:158-171`, `:173-186`):

```text
data = getPertandinganData(id); if !data return null
skor = getSkorSeni(data) | getSkorGanda(data)
data.skor_akhir = skor
setPertandinganData(id, data)                     # JSON.stringify whole object
p = PertandinganSeni.find(id)
p.skor_akhir = skor.totalNilai                    # number into varchar
p.tanggal_pertandingan = moment(new Date()).format("YYYY-MM-DD HH:mm:ss")
p.save()
return getPertandinganData(id)
```

- The score object is embedded inside the JSON (`skor_akhir.juriTeratas` is a full copy of the juror, including `daftarNilai`, penalties, `kemantapan`, and `diskualifikasi` if set). Payload is large and duplicates `dewanJuri`.
- DB column holds only the scalar; `tanggal_pertandingan` is overwritten on every press.
- **No status change**: the match stays `BERJALAN`; the juror "SELESAI" reloads the page for ganda (`resources/views/seni/ganda/juri.edge:34`, inline `onclick`) and regu (`regu-juri.js:308-310`), while tunggal's button has no handler at all (`tunggal/juri.edge:320-322`).
- **No diskualifikasi check** and no completeness check. DIS is visual only.
- If `query.type` mismatches the data shape, the wrong formula runs (ganda data scored as tunggal → `getTotalNilaiJurus` reads `daftarNilai` undefined → `TypeError`).
- Score edits after publish update the JSON but **not** `skor_akhir`; views keep the stale published value until the button is pressed again. Repeated publish recomputes; no unpublish. `resetPool`/`resetNomorPenampil` do not clear it.

### 3.7 `diskualifikasi`

- Only `dewanJuri[n].diskualifikasi = true` in JSON (`SeniService.js:126-130`).
- The DB column `pertandingan_seni.diskualifikasi` (`1620995291202_pertandingan_seni_schema.js:13`) is never written by seni code; it is read into init (`PertandinganService.js:360`) and stays `0/false`.
- UI: any DIS flag paints `"DIS"`; tunggal/regu display blanks **all** juror columns (`tunggal-display.js:28-38`, `regu-display.js:27-35`), ganda dewan only the disqualified juror (`ganda-admin.js:22-24`).
- Scoring ignores it; publish ignores it. No reset method.

### 3.8 Enums

`SeniHalaman.js:2-25`: `DEWAN {label:"Dewan Pertandingan"}`, `DISPLAY {label:"Display Pertandingan"}`, `JURI {label:"Juri Pertandingan"}`, `TIMER {label:"Timer Pertandingan"}`; `list = _.values(...)`. It is the four screen roles. `seni/admin.edge:97-102` lowercases `h.name` into URLs (`dewan/display/juri/timer`). `SeniController.halaman:35` uses the URL param directly in the view name and **does not validate against this enum**. The enum is not persisted/used for auth.

`KategoriType.js:1-8`: `KONTINGEN/KELAS/SENI/JABATAN`, the model-family discriminator for `KategoriService.getKategoriFactory` (`KategoriService.js:47-55`), where `"SENI" → KategoriSeni`. Used by `PesertaController.create:50` and `createSeniGroup:243`. It is **not** `kategori_seni.jenis` (TUNGGAL/GANDA/REGU) nor the free-text `nama`. `getKategoriTypes` (`:57-68`) returns only KONTINGEN/KELAS; seni is listed separately by `KategoriController.index:16-17` via `getKategoriSeniList:70-73`.

### 3.9 Socket event map (`start/socket.js`)

| Event | Lines | Service call / fields |
|---|---|---|
| `get-data-pertandingan-seni` | `:56-59` | `getPertandinganData(pertandinganId)` → emit (possibly null) |
| `input-skor-pengurangan` | `:61-67` | `inputSkorPengurangan(id, data, nomorJuri, nilai{nomorJurus,nilai})` |
| `input-skor-kemantapan` | `:69-75` | `inputSkorKemantapan(id, data, nomorJuri, nilai)` |
| `input-skor-hukuman` | `:77-83` | `inputSkorHukuman(id, data, nomorJuri, hukuman{kategori,nilai})` |
| `hapus-skor-hukuman` | `:85-91` | `hapusSkorHukuman(id, data, nomorJuri)` |
| `set-diskualifikasi` | `:93-99` | `setDiskualifikasi(id, data, nomorJuri)` |
| `seni-pengumuman-skor` | `:101-105` | `setPengumumanSkor(id, query.type)` |
| `input-skor-ganda` | `:110-116` | `inputSkorGanda(id, data, nomorJuri, nilai, kategoriNilai)` |
| `input-skor-hukuman-ganda` | `:118-124` | `inputSkorHukumanGanda(id, data, nomorJuri, kategori)` |
| `hapus-skor-hukuman-ganda` | `:126-132` | `hapusHukumanGanda(id, data, nomorJuri)` |
| `timer-command` | `:45-47` | relay only |
| `refresh-pertandingan` | `:137-156` | relay `refresh` to rooms containing `aktifId` |

All mutations are read-modify-write of the whole JSON, with no lock/version/transaction; two rapid events can lose an update. Room = `${query.type}-${query.pertandinganId}` (`:12`), so every screen of that type/match receives updates.

## 4. Lifecycle, status and page parameterisation

### 4.1 Status values

| Value | Written by | Mapped/read by |
|---|---|---|
| `BELUM_DIMULAI` | generation `JadwalSeniController.js:49`; reset loop `SeniController.js:54`; stop `SeniController.js:61`; buttons `jadwal/seni.edge:137`, `seni/admin.edge:43,84` | `getPertandinganStatus:206-209`; views |
| `BERJALAN` | `SeniController.js:58` | `getPertandinganStatus:210-213`; `pool:20`; `getPertandinganSeniAktif:377`; views |
| `SELESAI` | **never by seni code** | `getPertandinganStatus:214-217` |
| `SEMENTARA_BERJALAN` | nowhere | nowhere; `PertandinganStatus.js:2-4` does not match the actual seni vocabulary, and `getPertandinganStatus` does not map it |

`pertandingan_seni.status` has no default/CHECK. A NULL/unknown status makes `getPertandinganStatus` return `undefined`; Edge resolves `pertandingan.status.name/value` to `''`, so the row renders blank and all action buttons disappear (no error, but a dead row).

### 4.2 `mulaiPertandingan` (`SeniController.js:45-73`, route `start/routes.js:127`)

```text
p = PertandinganSeni.find(id)
if (!status):
  for other in PertandinganSeni.where({nomor_pool}): other.status='BELUM_DIMULAI'; save()
  p.status='BERJALAN'; save()
else: p.status=status; save()
if (p.data_pertandingan == null || s.isBlank(p.data_pertandingan)):
  p.data_pertandingan = JSON.stringify(initData(p)); save()
return route('JadwalSeniController.jadwalSeni')
```

- The reset query filters **only `nomor_pool`**, no `tournament_id` → starting pool 1 in one tournament resets pool-1 rows in every tournament.
- Reset does not clear `data_pertandingan`, `skor_akhir`, or `tanggal_pertandingan`; a restarted match resumes old scores.
- Stop posts `status=BELUM_DIMULAI` (truthy), so only the target row changes.
- Init is skipped unless data is `null` or `isBlank()` true. `isBlank('{}')` is **false**, so seeded `'{}'` rows never initialise.
- No transition validation, no "another match is running" check; `status` is accepted verbatim (only CSRF is enforced).
- Redirect (302), but the AJAX caller reloads on `.done` (`public/js/digisilat-admin.js:615-645`).

### 4.3 `:nomor_pool/:halaman` (routes `start/routes.js:128-129`)

`pool` (`:15-28`): `getPertandinganPool(nomor_pool, tournament)` → raw list with status object/category/pesilat/kontingen; `pertandinganAktif = _.find(list, el => el.status.name=='BERJALAN')`; renders `seni.admin` with `halaman: Halaman.list`.

`halaman` (`:30-43`):

```text
p = getPertandinganSeniAktif(nomor_pool, tournament)   # null if none
tipe = getTipeSeni(p.kategori_id)                      # throws if p null
page = `seni.${tipe}.${params.halaman}`
render(page, {nomor_pool, pertandingan:p, tournament, request_params: request.get()})
```

- If no match in the pool is BERJALAN, `p` is null (`PertandinganService.js:373-382`) and `p.kategori_id` throws → 500. Opening a screen before "Mulai" (or after "Stop") fails.
- `:halaman` is not whitelisted; any other value is a missing-view error, and the raw param is concatenated into a filesystem-backed view name.
- `getPertandinganPool` is tournament-scoped, so the active lookup is correct; only start is not.

| `:halaman` | View | JS module | Main data |
|---|---|---|---|
| `dewan` | `seni/<tipe>/dewan.edge` | `tunggal-admin.js` / `ganda-admin.js` / `regu-admin.js` | `pertandingan.{nomor_pool,nomor_penampil,pesilat.nama,kontingen.nama}`, tournament header, `request_params.for_printed`; live `dewanJuri`/`skor_akhir`; "Pengumuman Skor" button |
| `display` | `seni/<tipe>/display.edge` | `*-display.js` | `pertandingan.kategori.nama`, `pesilat.nama`, `kontingen.nama`, pool/performer, logos; live scores; timer clock |
| `juri` | `seni/<tipe>/juri.edge` | `*-juri.js` | only `pertandingan_id`; optional `?nomor_juri` is rendered as a hidden input (`tunggal/juri.edge:6-8`) but the JS uses the modal select, so it is ignored |
| `timer` | `seni/<tipe>/timer.edge` | `*-timer.js` | `pertandingan_id` only; ephemeral timer |

`layouts/pertandingan.edge:36-38` supplies hidden `pertandingan_id`, `tournament_id`, `csrf`. Page JS calls `DigiSilat.createSocket(type,name,id)` (`public/pertandingan/common/globals.js:133-138`) → `io({query:{type,name,pertandinganId}})`; server joins `${type}-${id}`. `name` is informational.

### 4.4 Timer

Timer JS emits `timer-command {countdown:N, command:'set'|'start'|'stop'|'reset'}`; server relays to the room (`start/socket.js:45-47`). Display pages run `easytimer.Timer({precision:"secondTenths", countdown:false})` and show `timer.getTimeValues().toString().substring(3)` (`tunggal-display.js:145-149`, `ganda-display.js:120-124`, `regu-display.js:142-146`). No persistence; reload loses state; the timer page's own clock is hidden (`tunggal/timer.edge:17`).

### 4.5 "Selesai"

Only a juror-page SELESAI control (reload for ganda/regu, no-op for tunggal); no finish/publish-winner action except "Pengumuman Skor". In practice the lifecycle is `BELUM_DIMULAI ↔ BERJALAN`; `SELESAI` is unused for seni.

## 5. Rounding/formatting of displayed scores

No rounding, truncation, decimal normalisation or averaging exists. Inputs are integers (`parseInt`); arithmetic is integer JS. Exact display expressions:

1. Tables: `{{ pertandingan.skor_akhir ? pertandingan.skor_akhir : "-"  }}` — `seni/admin.edge:38,79`, `jadwal/seni.edge:58,132`. DB `skor_akhir` is `varchar(255)` (`1620995291202_pertandingan_seni_schema.js:12`), assigned a number at `SeniService.js:152,167,182`, stored as text (`"456"`), no padding/decimals.
2. Dewan: `$(".js-tunggal-admin__total-nilai").text(skor_akhir.totalNilai)` (`tunggal-admin.js:38`); `$("#total-nilai").text(...)` (`ganda-admin.js:84`); `$(".total-nilai").text(...)` (`regu-admin.js:59`).
3. Display: `$tabelTotal.find('.total-skor').text(skor_akhir.totalNilai)` (`tunggal-display.js:112`); ganda `.skor` (`ganda-display.js:70`); regu `.skor` (`regu-display.js:110`).
4. Per-juror totals: `getTotalNilai(juri)` → `.text(...)` (`tunggal-admin.js:91-94`, `tunggal-juri.js:48`, `regu-admin.js:112-115`, `regu-display.js:98-101`; ganda `ganda-admin.js:39`, `ganda-display.js:34`).
5. Hukuman: tunggal/regu render the raw negative sum (`tunggal-display.js:92-95`, `tunggal-juri.js:51`, `tunggal-admin.js:87-90`, `regu-admin.js:108-111`, `regu-display.js:90-93`); ganda shows a negative text although JSON counts are positive — admin/display build `if (total===0) return 0; else return "-" + total.toString()` (`ganda-admin.js:53-57`, `ganda-display.js:47-51`), juri multiplies by −1 (`ganda-juri.js:113`).
6. Kemantapan/kekompakan raw: `tunggal-juri.js:49`, `regu-juri.js:49`, `regu-admin.js:116-118`.
7. Date: `moment(new Date()).format("YYYY-MM-DD HH:mm:ss")` (`SeniService.js:153,168,183`), displayed raw (`tunggal-admin.js:41-43`, `ganda-admin.js:87-89`, `regu-admin.js:62-64`).
8. Timer: `timer.getTimeValues().toString().substring(3)` (`tunggal-display.js:148`, `ganda-display.js:123`, `regu-display.js:145`) → `MM:SS` (hours dropped).
9. No `toFixed`/`Math.round`/`parseFloat` in any seni file (repo grep).

UI impact: everything is an integer, e.g. total `456` (not `152.00`). A rewrite storing REAL/decimals changes every printed/displayed number unless explicitly mapped.

## 6. Exact `data-pertandingan-seni` payload

Producer `SeniService.getPertandinganData(id)` (`:20-35`), emitted verbatim by `start/socket.js:52-55` (`io.to(room).emit('data-pertandingan-seni', data)`). No envelope/event id/timestamp.

```js
const p = await PertandinganSeni.find(id); if (!p) return null
const data = JSON.parse(p.data_pertandingan)
const pesilat = await pesilatService.getPesilatSeni(p.pesilat_seni_id)
const kategori = await KategoriSeni.find(p.kategori_id).then(r => r.toJSON())
data.pesilat = pesilat; data.kategori = kategori
data.nomor_pool = p.nomor_pool; data.nomor_penampil = p.nomor_penampil
data.tanggal_pertandingan = p.tanggal_pertandingan
return data
```

| Field | Type | Source / notes |
|---|---|---|
| `id` | number | init only (`getMasterDataPertandinganSeni:353`); **not refreshed** on read |
| `nomor_pool` | number\|null | refreshed from row (`:30`) |
| `nomor_penampil` | string\|null | refreshed (`:31`) |
| `pesilat` | object | full `pesilat_seni` row + `kategori_seni` + `kontingen` (full rows), `PesilatService.js:77-86` |
| `kategori` | object | full `KategoriSeni` row (`id,created_at,updated_at,nama,tournament_id,jenis`) |
| `tanggal_pertandingan` | string\|null | `YYYY-MM-DD HH:mm:ss` after publish |
| `skor_akhir` | object\|null | absent on broken/`{}` rows; null after correct init |
| `diskualifikasi` | boolean | from DB row; always false in practice |
| `dewanJuri` | object | keys `"1".."5"`; absent on broken rows |
| `dewanJuri[n].nama` | string | always `""` |
| `dewanJuri[n].nomorJuri` | number | 1–5 |
| `dewanJuri[n].daftarNilai` | array | tunggal 14 × `{nomorJurus,jumlahNilai}`; regu 12; ganda absent |
| `dewanJuri[n].pengurangan` | array | `{nomorJurus,nilai:-1}` |
| `dewanJuri[n].hukuman` | array | tunggal/regu: `{kategori,nilai:-5|-10}` |
| `dewanJuri[n].kemantapan` | number | default 0; regu UI calls it "kekompakan" |
| `dewanJuri[n].nilaiHukuman` | object | ganda only, 7 keys, positive counts |
| `dewanJuri[n].nilaiSerangBela` / `nilaiKemantapan` / `nilaiPenghayatan` | number | ganda only, default 0 |
| `dewanJuri[n].diskualifikasi` | boolean | present only after `set-diskualifikasi` |

`skor_akhir` shape (`:243-249`, `:341-347`):

```json
{"juriTeratas": {full juror object}, "juriTerendah": {full juror object},
 "totalNilai": 456, "nilaiTeratas": 154, "nilaiTerendah": 144}
```

The embedded juror objects are full copies (including `daftarNilai`, penalties, and DIS), so `skor_akhir` duplicates `dewanJuri` and can be stale.

Transport notes: room `${query.type}-${query.pertandinganId}` (`:12`); broadcast includes sender. `get-data-pertandingan-seni` without id returns without emitting (`:57`); unknown id → `getPertandinganData` null → emits `null` (`:53-54` has no guard), crashing page JS (`data.dewanJuri` on null). `JSON.parse` has no guard: `NULL` → `null`, then `:28` throws; invalid JSON throws. A real seeded payload for row 5 (`data '{}'`):

```json
{
  "pesilat": {"id":5,"created_at":null,"updated_at":null,"kategori_seni_id":7,"kontingen_id":5,
    "tournament_id":5,"nama":"Dikposa Rahmawati",
    "kategori_seni":{"id":7,"created_at":null,"updated_at":null,"nama":"Tunggal Putri","tournament_id":5,"jenis":"TUNGGAL"},
    "kontingen":{"id":5,"created_at":null,"updated_at":null,"nama":"Sulawesi Selatan","tournament_id":3}},
  "kategori": {"id":7,"created_at":null,"updated_at":null,"nama":"Tunggal Putri","tournament_id":5,"jenis":"TUNGGAL"},
  "nomor_pool": 1, "nomor_penampil": "1", "tanggal_pertandingan": null
}
```

No `dewanJuri`, `skor_akhir`, `diskualifikasi`, or `id` — `getPertandinganData` only adds the fields it sets.

## 7. Rekap medali seni

### 7.1 The feature does not exist

- Route `GET|POST pertandingan/rekap-medali-seni` → `JadwalTandingController.rekapSeni` (`start/routes.js:96-97`).
- Handler (`JadwalTandingController.js:183-191`):

```js
async rekapSeni({request, view, response}) {
  const tournament = request.activeTournament
  const kategoriList = []                       // unused
  view.render('rekap.rekap-medali-seni', {tournament})
  return
}
```

- `resources/views/rekap/rekap-medali-seni.edge` **does not exist** (only `rekap-juara.edge`, `rekap-medali.edge`); the route fails at render.
- No link in `layouts/layout.edge` (only rekap-juara/rekap-medali, `:107-113`).
- `RekapService` is **tanding-only**: reads `pertandingan`, `Eliminasi`, `Kualifikasi`, `findRootPertandingan`, `kelas_id`; `getRekapMedali` iterates tanding `kelasList` (`:141-244`). No `kategori_seni`/`pertandingan_seni` branch.
- `rekap-medali.edge` has one column group per kelas; no seni category. `rekap-juara.edge` expects tanding `juara1/juara2/juara3` from elimination data.

So **no seni medal is counted and no seni juara is determined today**. The only artefact is the manually published `skor_akhir`.

### 7.2 What exists and what is missing

Available: `pertandingan_seni.kategori_id`, `pesilat_seni_id`, `nomor_penampil`, `nomor_pool`, `skor_akhir` (string, only after publish), `data_pertandingan` (breakdown), `pesilat_seni.kontingen_id`. Missing decisions:

1. No ranking/juara field; rank must be derived from `skor_akhir` within a category (no final/pool distinction exists).
2. No tie-break rule stored at row level (only nested in `data_pertandingan.skor_akhir`).
3. DIS not reliable/persisted; must be excluded explicitly.
4. No completeness flag beyond `skor_akhir IS NOT NULL` (a category can be half-published).
5. No multi-round/final concept; winners are simply sorted totals.
6. No seni kontingen aggregation helper; resolve `pesilat_seni.kontingen_id → kontingen.nama`, group by `kategori_seni.id`.

Rewrite contract: rank published `skor_akhir` per `kategori_id` descending, exclude DIS, apply an explicit tie-break, map to juara 1/2/3 (or 1/2/3-3 per federation rule), aggregate emas/perak/perunggu per kontingen and category. Do not reuse the tanding bracket logic.

## 8. Invariants, quirks and bugs

Legend: **P** = preserve for parity; **F** = consciously fix; **?** = product decision.

| # | Finding | Evidence | Class | UI/data impact |
|---|---|---|---|---|
| B1 | Comma-operator type fallback; `jenis` only exact uppercase; no BEREGU/trim. | `PertandinganService.js:390,392,396-398` | F | Regu/`jenis`-null categories get the ganda template/formula and wrong page family. |
| B2 | `getPertandinganSeniList` returns `pertandinganList`, not `responseList`. | `PertandinganService.js:110-116` | F (fragile) | Works only because `prosesPertandinganSeni` mutates objects; filtering/raw status lost if refactored. |
| B3 | Start resets by `nomor_pool` across all tournaments. | `SeniController.js:50-56` | F | Starting pool 1 can stop another tournament's pool 1. |
| B4 | Init skipped for `'{}'`/`'[]'`/`'null'`; `isBlank` only tests whitespace. | `SeniController.js:65-70`; seed | F | Seeded row 5/6 never gets `dewanJuri`; unscoreable. |
| B5 | Generation non-transactional; retry duplicates; generates from stale draw rows. | `JadwalSeniController.js:33-68`; `UndianService.js:68-81` | F | Partial/duplicate schedules and performances. |
| B6 | No pool/performer validation; free-text performer; duplicate allowed. | `JadwalSeniController.js:100-121` | F | Out-of-range pools, ambiguous prints, no uniqueness. |
| B7 | `resetPool` leaves performers/status/scores; `resetNomorPenampil` leaves pools/status. | `JadwalSeniController.js:123-140` | F | “Reset” is partial; restarted matches resume old scores. |
| B8 | Performer sort is lexicographic (`"10"` < `"2"`); pool keys lexical. | `JadwalSeniController.js:159-160,192-206,235-236` | F | Wrong print order. |
| B9 | `skor_akhir` varchar, assigned number; DIS column unused. | migration `:12-13`; `SeniService.js:152,167,182` | F/? | String ordering (`"100"` < `"99"`); DIS cannot be trusted. |
| B10 | Total = sum of 3 middle jurors, no mean/rounding. | `SeniService.js:230-250,328-348` | P | Changing to average/decimals changes every score. |
| B11 | Only one max/min dropped; ties remain; first index wins. | `SeniService.js:195-228,365-398` | ? | Tied max/min can distort the total; federation rule needed. |
| B12 | Juror loops assume exactly 5 contiguous keys; missing juror throws. | `SeniService.js:198-228` | F | Corrupt/partial card crashes publish. |
| B13 | `inputSkorPengurangan` only guards `< 1`; arbitrary payload accepted. | `SeniService.js:99-106` | F | Malformed client can alter scores. |
| B14 | `kemantapan` unbounded (label says 50–60); hukuman payload unvalidated. | `SeniService.js:108-118` | F | Out-of-range/positive penalties inflate totals. |
| B15 | Ganda weights every non-`w-10` key as 5; `+=1` on unknown key → NaN→null; unknown component silently ignored. | `SeniService.js:293-314,355-363` | F | Silent wrong totals/corrupt penalties. |
| B16 | DIS is JSON-only, not excluded from score/publish, not DB, not resettable, not status. | `SeniService.js:126-130,143-186` | F | DIS screen show can still publish a number. |
| B17 | Publish trusts `query.type`; no completeness check; blank card = 300/0; no SELESAI; repeatable. | `start/socket.js:102`; `SeniService.js:132-186` | F | Wrong formula/incomplete official results; status stuck. |
| B18 | Post-publish edits do not refresh `skor_akhir`. | `SeniService.js:20-35`; views | F | Stale displayed/printed results. |
| B19 | Whole-JSON read-modify-write, no lock/version/transaction. | `SeniService.js:37-44`; socket handlers | F | Lost concurrent juror updates. |
| B20 | `JSON.parse` unguarded; null payload emitted for unknown id; page JS assumes object. | `SeniService.js:24,28`; `start/socket.js:52-55` | F | Socket handler rejection / blank judge screens. |
| B21 | `:halaman` 500s without BERJALAN match; param not whitelisted. | `SeniController.js:33-35` | F | Opening screen before start crashes; arbitrary view path risk. |
| B22 | Status vocabulary mismatch (`SEMENTARA_BERJALAN` vs `BERJALAN`); seni never sets SELESAI. | `PertandinganStatus.js:1-7`; `SeniController.js:54-58` | F | Unknown status renders blank cells and removes all actions. |
| B23 | Massal registration mishandles single-row strings; inserts not awaited; empty category accepted. | `PesertaController.js:253-284`; admin JS `:833-838` | F | 1-character participant name; redirect races inserts. |
| B24 | No team/member validation; `anggota_seni` unused; `nama` is one label. | migrations/models; §1.5 | F | Cannot enforce 1/2/3 members, distinctness, or kontingen quota. |
| B25 | `PesilatSeni.kontingen()` wrong relation (`hasOne`); `AnggotaSeni`/`SeniInterface` dead. | `PesilatSeni.js:16-18`; DTO grep | F (cleanup) | Latent wrong queries; misleading rewrite. |
| B26 | Category hard delete with no dependent check; generation `findOrFail` later aborts. | `KategoriController.js:66-70`; migration | F | Orphan `pesilat_seni`/`pertandingan_seni`; broken schedule. |
| B27 | `manualUpdateKategori` name heuristics, all tournaments, no BEREGU. | `KategoriController.js:72-90` | F | Categories remain null/mis-typed. |
| B28 | `undian.is_locked` used but absent in seeded DB. | `UndianController.js:27,42,201-208`; missing schema | F (drift) | Lock UI/action broken on this DB. |
| B29 | Redraw keeps stale `peserta_undian`; can duplicate `nomor_undian`. | `UndianService.js:68-81` | F | Duplicate performers/stale matches. |
| B30 | `jadwalSeni` select compares `kelas`, not `kategori`. | `jadwal/seni.edge:23`; controller `:92-97` | F (cosmetic) | Selected category not highlighted. |
| B31 | `range(n)` relies on Edge one-arg semantics; works only via `$loop.index+1`. | `jadwal/seni.edge:97-99` | P (fragile) | A conventional `range(1,n)` would shift pool numbers. |
| B32 | No auth/RBAC on seni routes (groups commented). | `start/routes.js:22,78,81,131` | ? | Anyone with URL can score/publish/start. |
| B33 | `nomor_penampil` no uniqueness/format; seed duplicates "1". | migration; §9 | F | Ambiguous schedule/prints. |
| B34 | POST mutations return 302 and rely on reload; no JSON API. | controllers; admin JS | F (architecture) | Hard to test/automate in rewrite. |
| B35 | `setPertandinganData` persists any client shape; no schema/version. | `SeniService.js:37-44` | F | Data drift across matches. |

## 9. Seeded scenarios

### 9.1 Seed facts

Tournament `id=5` "Pra Porda 2021": `is_active=1`, `jumlah_pool=2`, `jadwal_seni_generated=1`, `jadwal_generated=1`, `jumlah_gelanggang=2`.

Seni categories used by tournament 5:

```text
4 Tunggal Putra TUNGGAL | 5 Ganda Putra GANDA | 6 Regu Putra REGU
7 Tunggal Putri TUNGGAL | 8 Ganda Putri GANDA | 9 Regu Putri REGU
```

Other `kategori_seni` rows: id 3 (tournament 3), ids 10–15 (tournament 10), id 16 (`nama="Tunggal Putri"`, `tournament_id=NULL`, `jenis=NULL`; excluded from tournament-5 lists, but global queries see it).

`pesilat_seni` (6 rows, all tournament 5): `2 Hafizh Anjani` (kat 4, kontingen 5), `3 Farizi Hamada` (5, 12), `4 Yusuf Wildani` (6, 7), `5 Dikposa Rahmawati` (7, 5), `6 Radja Agustiana` (8, 12), `7 Aldi Kahfi` (9, 7). Kontingen 5 = "Sulawesi Selatan" (row belongs to tournament 3), 7 = "Aceh", 12 = "DKI Jakarta". `anggota_seni`: **0 rows**.

`peserta_undian` seni rows: id 10 (undian 3, pesilat_seni 2, nomor 1), id 11 (undian 4, pesilat_seni 5, nomor 1), id 12 (undian 5, pesilat_seni 3, nomor 1). `undian` 3/4/5 are `type='seni'`, `draw_count=1`, for kategori 4/7/5. No `is_locked` column in this DB.

`pertandingan_seni` (3 rows, all `tanggal_pertandingan NULL`, `skor_akhir NULL`, `diskualifikasi 0`):

```text
id 4: BELUM_DIMULAI | kategori 4 | pool 2 | penampil "1" | peserta_undian 10 | pesilat 2 | data NULL
id 5: BERJALAN      | kategori 7 | pool 1 | penampil "1" | peserta_undian 11 | pesilat 5 | data '{}'
id 6: BELUM_DIMULAI | kategori 5 | pool 1 | penampil "1" | peserta_undian 12 | pesilat 3 | data '{}'
```

### 9.2 Scenario A — pool 2, id 4 (`data NULL`)

`/seni/pool/2` renders `seni.admin` with no BERJALAN row; Edge resolves missing properties to `''`, so the Mulai button gets `data-aktif=""`. `/seni/pool/2/dewan` **before** starting 500s at `SeniController.js:34` (no active match). Pressing "Mulai" on id 4 posts to `mulaiPertandingan`; `data_pertandingan == null`, so it builds the tunggal init (14 jurus, `skor_akhir:null`, `diskualifikasi:false`, 5 jurors), saves, and redirects. A page/room for id 4 cannot normally be opened while BELUM_DIMULAI (the `halaman` action 500s), but a direct/stale socket client hitting `get-data-pertandingan-seni` before init would run `JSON.parse(null)` → `null` then throw at `SeniService.js:28`; the async handler rejects without emitting (unhandled on modern Node).

### 9.3 Scenario B — pool 1, id 5 (`BERJALAN`, `data '{}'`) — broken live match

- `s.isBlank('{}') === false`, so "Mulai" (after a stop) never initialises it; payload is exactly the one at the end of §6.
- Dewan (`tunggal-admin.js:16-31`): `for...in undefined` loops nothing; `data.skor_akhir != null` false; the dewan table stays empty. The display page keeps its hard-coded placeholders (`tunggal/display.edge:45-73`, e.g. 86/60/-20/126) because its socket render also no-ops.
- Juri (`tunggal-juri.js:30-41`): `data.dewanJuri[nomorJuri]` → `TypeError: Cannot read properties of undefined`; no scoring inputs.
- "Pengumuman Skor": `setPengumumanSkorTunggal → getSkorSeni → getJuriMax(undefined)` → the argument access `dewanJuri["1"]` throws at `SeniService.js:198`; no result is published.
- It is the only seeded BERJALAN row, so the demo/live state is unscoreable. The migration should treat `NULL`/`{}` as uninitialised.

### 9.4 Scenario C — pool 1, id 6 (`'{}'`, BELUM_DIMULAI) and duplicate performers

Pool 1 contains id 5 and id 6, both `nomor_penampil="1"`; id 5 is BERJALAN. The schedule/print shows two "Penampil 1" rows. Starting id 6 resets all `nomor_pool=1` rows in every tournament to BELUM_DIMULAI, then sets id 6 BERJALAN; its `'{}'` data repeats §9.3 for ganda (`ganda-admin.js:19-41` loops nothing, `ganda-juri.js:81-91` throws). There is no way to distinguish the two performances in print beyond category.

### 9.5 A correct init for id 5 (if `{}` were treated as uninitialised)

The init has exactly these keys (daftarNilai abbreviated):

```json
{
  "id": 5, "nomor_pool": 1, "nomor_penampil": "1",
  "pesilat": {"id":5,"created_at":null,"updated_at":null,"kategori_seni_id":7,"kontingen_id":5,
    "tournament_id":5,"nama":"Dikposa Rahmawati",
    "kategori_seni":{"id":7,"nama":"Tunggal Putri","jenis":"TUNGGAL",...},
    "kontingen":{"id":5,"nama":"Sulawesi Selatan",...}},
  "kategori": {"id":7,"nama":"Tunggal Putri","jenis":"TUNGGAL",...},
  "tanggal_pertandingan": null, "skor_akhir": null, "diskualifikasi": false,
  "dewanJuri": {
    "1": {"nama":"","nomorJuri":1,
          "daftarNilai":[{"nomorJurus":1,"jumlahNilai":7}, "...", {"nomorJurus":14,"jumlahNilai":9}],
          "pengurangan":[],"hukuman":[],"kemantapan":0},
    "2": "...", "3": "...", "4": "...", "5": "..."
  }
}
```

Ganda init (id 6) has no `daftarNilai`; each juror has the 7-key `nilaiHukuman` all zero plus three zero components (§3.1). Regu uses 12 entries.

### 9.6 Published sample (verified)

If the §3.5 tunggal card were entered for id 5 and "Pengumuman Skor" pressed: `skor_akhir` = `{juriTeratas:J2, juriTerendah:J5, totalNilai:456, nilaiTeratas:154, nilaiTerendah:144}`; `pertandingan_seni.skor_akhir = "456"`; `tanggal_pertandingan` e.g. `"2026-12-10 19:30:00"`; `status` remains `BERJALAN`. Jadwal tables display `456`; dewan marks J2 (TERTINGGI) and J5 (TERENDAH).

## 10. Rewrite checklist (Bun + SQLite)

1. **Model performing units explicitly** (`team`/`team_member` or typed participant + member rows). Enforce tunggal=1, ganda=2, regu=3, distinct members, kontingen quota in one shared validator. Keep the label field for display.
2. **Make `jenis` a CHECK/enum** (`TUNGGAL|GANDA|REGU`), uppercase, authoritative; migrate legacy names once with explicit cases.
3. **Normalise `data_pertandingan`** into typed tables or a versioned JSON schema; remove the embedded `skor_akhir` copy (compute on read or store an immutable result row).
4. **Decide and document the score rule**: sum of 3 middle jurors (current) vs mean; max/min tie-break; integer vs decimal; DIS exclusion. Store `skor_akhir` as INTEGER/REAL, never varchar.
5. **Separate lifecycle** (`SCHEDULED → ON_STAGE → SCORING → PUBLISHED → COMPLETED`, plus `DISQUALIFIED`); publish is idempotent and complete-only; reset/disqualify first-class.
6. **Real pool scheduling**: pool table/assignment with unique `(tournament, pool, performer_no)`, numeric ordering, optional auto-distribute; validate `jumlah_pool` changes and clear/archive explicitly.
7. **Transaction draw + generation**; delete stale `peserta_undian` on redraw; explicit reset+generate with audit trail.
8. **Build seni medal recap first-class**: rank published results per category, exclude DIS, agreed tie-break, aggregate emas/perak/perunggu per kontingen/category; do not reuse the tanding bracket service.
9. **Realtime contract**: keep `data-pertandingan-seni` only for parity; otherwise typed/versioned payload. Validate room/type against the match category server-side; never derive the formula from the handshake.
10. **Validation/security**: whitelist `:halaman` against `SeniHalaman`, add auth/RBAC, validate juror numbers/ranges/penalty categories, guard `JSON.parse`.
11. **Seed cleanup**: treat `NULL`/`{}` as uninitialised; numeric/zero-padded unique `nomor_penampil`; reconcile `is_locked`.
12. **Pin constants and regression fixtures**: `[7,6,5,7,6,8,11,7,6,12,6,5,5,9]`, `[9,9,10,9,7,8,9,11,9,4,8,7]`, weights 5/10, 5 jurors; fixtures tunggal total `456`, ganda total `216`.

## Appendix — index

- Init/templates: `SeniService.js:46-97`; `DTO/pertandingan_{seni,ganda,regu}.json`.
- Inputs: `SeniService.js:99-130` (tunggal/regu), `:293-326` (ganda).
- Math: `SeniService.js:188-288`, `:328-398`.
- Publish: `SeniService.js:132-186`; socket `start/socket.js:101-105`.
- Payload: `SeniService.js:20-44`; socket `start/socket.js:52-59`.
- Scheduling: `JadwalSeniController.js:18-242`; `PertandinganService.js:91-125,368-401`.
- Pages/lifecycle: `SeniController.js:15-73`; `start/routes.js:100-129`.
- Rekap stub: `JadwalTandingController.js:183-191`; `start/routes.js:96-97`; `RekapService.js` tanding-only.
