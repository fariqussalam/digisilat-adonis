# 03 — Tanding (fight) engine audit (AdonisJS 4.1 → Bun + SQLite rewrite)

Repo `/home/agent/digisilat-adonis`, branch `rewrite`, HEAD `5ab4049`. Scope: the **tanding** engine — data
model, bracket generation, jadwal/gelanggang scheduling, match lifecycle + scoring, rekap, print/export, and
the `data-pertandingan` payload. Companions: `docs/audit/01-http-routes.md` (routes/middleware) and
`docs/audit/05-realtime.md` (socket transport, rooms, the read-modify-write race).

Read in full: the 7 services in scope, `TandingController`/`JadwalTandingController`/`UndianController`,
`app/Enums/*`, `app/DTO/*`, `app/Models/*`, the competition migrations, `start/{routes,socket}.js`, the tanding/
jadwal/undian/rekap Edge views + layouts, `public/pertandingan/common/{globals,model}.js`, the tanding `*.js`
modules, `public/js/digisilat-admin.js`, and the DOCX/XLSX templates.
Evidence = source reading **plus SQLite queries** on `database/digisilat.sqlite` (3 tournaments, 31 kelas,
14 pesilat, 5 undian, 12 peserta_undian, **11 pertandingan**, 6 kualifikasi, 4 eliminasi, 2 settings).
`node_modules/` is absent, so the app was not executed; framework-runtime behaviour is marked **[inferred]**.

## 1. Data model in practice

### 1.1 Tables and the practical tree

```
tournament (id, nama, tempat, waktu, is_active, logo_1, logo_2,
            jadwal_generated, jumlah_gelanggang, jadwal_seni_generated, jumlah_pool)
 └ kelas (id, nama, tournament_id)
    ├ pesilat (id, nama, kelas_id, kontingen_id, tournament_id) └ kontingen (id, nama, tournament_id)
    ├ undian (id, type='tanding', tournament_id, kelas_id, kategori_seni_id, draw_count, is_locked?)
    │   └ peserta_undian (id, undian_id, pesilat_id, pesilat_seni_id, nomor_undian)
    └ pertandingan (id, tanggal_pertandingan, skor_merah, skor_biru, pemenang, alasan_kemenangan,
                    status, tournament_id, kelas_id, ronde, data_pertandingan TEXT, jenis,
                    nomor_gelanggang, nomor_partai)
        ├ kualifikasi (pertandingan_id, merah_id → pesilat.id, biru_id → pesilat.id)     -- round 1 only
        └ eliminasi  (pertandingan_id, pemenang_a_id → pertandingan.id,
                                       pemenang_b_id → pertandingan.id)                   -- rounds 2..R
```

Models are bare (no relations) — `app/Models/{Pertandingan:6-10,Kualifikasi:6-10,Eliminasi:6-10,Undian:8-13,
PesertaUndian:8-12,Kelas:6-13,Tournament:6-11}.js`; every join is hand-written `query().where({…})`, so
**no cascade** exists between `pertandingan` and its child row. Schema sources:
`1616170012060_pertandingan_schema.js:8-21`, `1616183693084_…:8-11` (`jenis`), `1616224556903_…:8-11`
(`nomor_gelanggang INTEGER`, `nomor_partai VARCHAR`), `1616170025585_…:8-15`, `1616170035611_…:8-15`,
`1615817213762_undian_schema.js:8-16` (`draw_count INT NOT NULL DEFAULT 0`), `1615817232746_…:8-15`,
`1615900985682_…:8-11` (`jadwal_generated`), `1616224477478_…:8-11` (`jumlah_gelanggang`),
`1624810777842_…:8-11` (`undian.is_locked` — **not applied in the live DB**, §8.4).

### 1.2 Two different "ronde"s (naming trap)

| Column | Meaning | Range |
|---|---|---|
| `pertandingan.ronde` | bracket round | `1..R`, 1 = `KUALIFIKASI`, R = final |
| `data_pertandingan.ronde` (JSON) | scoring round (babak) | `1..3`, clamped at `TandingService.js:93-94` |

Unrelated. Init copies the bracket round into the JSON (`TandingService.js:151`), so a final starts at
scoring round 2–3 unless reset. Seeded proof: every payload has `ronde: 3` while owners are bracket rounds 1–2.

### 1.3 `jenis` is materialised twice

`pertandingan.jenis ∈ {"KUALIFIKASI","ELIMINASI"}` set at `PertandinganService.js:274`/`:297`, redundant with
the existence of the child row; `prosesPertandingan` dispatches on the string (`:127-171`). Naming trap:
`kualifikasi.merah_id/biru_id` are **pesilat** ids while `eliminasi.pemenang_a_id/pemenang_b_id` are
**pertandingan** ids of the two feeder matches — not "previous winners".

### 1.4 Status and winner-reason strings (no enums in effect)

`app/Enums/PertandinganStatus.js:1-5` declares `BELUM_DIMULAI | SEMENTARA_BERJALAN | SELESAI` but is **not
imported by any tanding code**; assignments are literals (`JadwalTandingController.js:137`,
`TandingController.js:24,27,31`, `PertandinganService.js:153,158,267,282,287`). The UI dictionary is
hard-coded in `PertandinganService.js:204-221` (`BELUM_DIMULAI → "Belum Dimulai"`,
`BERJALAN → "Sedang Berjalan"`, `SELESAI → "Selesai"`); `SEMENTARA_BERJALAN` has no entry ⇒
`getPertandinganStatus()` returns `undefined` ⇒ `status.value` in `jadwal/tanding.edge:79,169` throws.

`app/Enums/AlasanKemenangan.js:1-4` has only `MENANG_ANGKA` and is unused. Reasons are free text from the
browser list (`layouts/gelanggang.edge:49-56`, `layouts/pertandingan.edge:44-52`):
`"Menang Angka" | "Menang Teknik" | "Menang Mutlak" | "Menang W.M.P" | "Menang Undur Diri" |
"Menang Diskualifikasi"`, plus internal `"Menang BYE"` (`PertandinganService.js:283,288`).
No validation/normalisation: `pengumumanPemenang` stores it **verbatim** (`TandingController.js:85`),
`pengumumanPemenangBaru` stores it **lower-cased** (`:108`) and compares against `'menang angka'` (`:111`);
seed contains `"Menang Angka"`, `"Menang Mutlak"` and the typo `"Menang Teknk"` (row 12). A rewrite needs a
canonical enum + label map + a `lower(trim())` data migration (unknown → `LAINNYA`).

### 1.5 Draw semantics (`undian` / `peserta_undian`)

`UndianService.tanding` (`app/Services/UndianService.js:20-51`): load kelas pesilat (`:22-25`) →
`shuffleArray()` Durstenfeld with `Math.random` (`:106-114`) → `Undian.findOrCreate({kelas_id,
tournament_id})`, `draw_count = draw_count ? draw_count+1 : 1` (`:28-34`) → upsert `peserta_undian` with
`nomor_undian = i + 1` (`:36-49`). Consequences:

- **No seeding**: pure random permutation; byes are assigned by *number*, i.e. arbitrarily (§2.2).
- `draw_count` is a hidden audit counter (seeded: 12 for kelas 3, 7 for kelas 5).
- Re-draw overwrites `nomor_undian` in place, does **not** delete rows for pesilat that left the kelas, and
  does **not** touch `kualifikasi` ⇒ silent desync of an already-generated bracket (§8.1.2).
- `collectPesertaUndian` (`:84-103`) resolves rows via `Pesilat.findOrFail` / `PesilatSeni.findOrFail`, so a
  stale row pointing at a deleted athlete throws.
- `is_locked` is written by `UndianController.kunciUndian` (`UndianController.js:201-215`) and read by the
  views, but the column is absent in the seeded DB (migration `1624810777842` not applied; last entry in
  `adonis_schema` is `1624632403415`). And it **protects nothing**: `POST /undian/undi` never checks it nor
  `jadwal_generated` (`UndianController.js:136-140`).

### 1.6 Global template settings

Global key/value table (`1615829127948_add_setting_type_schema.js:8-11`) with two rows: `TEMPLATE_BAGAN`
(3701 B, `{"brackets":{"2":…,…,"19":…}}`) and `TEMPLATE_TANDING` (1146 B, the initial `data_pertandingan`,
identical to `templates/init_data_pertandingan.json`: `{id, ronde, merah, biru, kelas, pemenang:"-",
nomor_partai:"1", dewanJuri:{"1":{nama,nomorJuri,penilaian:[]},…,"5":…}}`).
`getTemplateBagan` (`PertandinganService.js:52-63`) reads `JSON.parse(setting_value).brackets[n]` and returns
`{jumlahPeserta, matchups: bagan.data.teams}`; **only sizes 2..19 exist** ⇒ n=0/1/≥20 crash generation (§2.7)
while the Excel template ships sheets to 50. `setupInitData` (`TandingService.js:146-157`) overwrites only
`id`, `nomor_partai`, `ronde`, `merah`, `biru`, `kelas`; the literal 12/"1"/"-" are placeholder residue.

## 2. Bracket generation

### 2.1 Entry point and per-kelas loop

`GET /pertandingan/generate-jadwal` → `JadwalTandingController.generateJadwal:21-70` (`routes.js:85`):

```
if tournament.jadwal_generated: redirect away                       # :24-26
for each kelas of tournament:                                        # :34-53
    undian = first undian for (kelas, tournament)
    if !undian: skip
    pesertaUndian = select * from peserta_undian where undian_id
    jsonUndian.peserta      = { pesilat_id: nomor_undian }           # :44-49
    jsonUndian.jumlahPeserta = size(pesertaUndian)                   # :50
for each undian: PertandinganService.generateJadwal({undian}, tournament)   # :57-64
redirect jadwalTanding                                               # :69
```

Whole body in one `try/catch` (`:33,65-67`) whose handler redirects to `TournamentController.index`:
**no transaction**, and `jadwal_generated` is flipped inside each per-kelas call (§2.6). Generation uses the
`peserta_undian` row count — not `draw_count`, not the kelas' pesilat count, not the browser preview count.

### 2.2 Bagān template (verified contents)

Power-of-two bracket; round 1 already contains the empty slots. `slots = 2^ceil(log2 n)`,
`total matches = slots − 1`, `byes = slots − n` for all 2..19.

| n | round-1 matchups (U = `"Undian:k"`) | byes | phantom | matches |
|---|---|---|---|---|
| 2 | [U1,U2] | 0 | 0 | 1 |
| 3 | [U1,–][U2,U3] | 1 (U1) | 0 | 3 |
| 4 | [U1,U2][U3,U4] | 0 | 0 | 3 |
| 5 | [U1,–][U2,U3][–,–][U4,U5] | 3 | 1 | 7 |
| 6/7/8 | [U1,–][U2,U3][U4,U5][U6,–] / [U1,U2][U3,U4][U5,U6][U7,–] / 4 full pairs | 2/1/0 | 0 | 7 |
| 9 | [U1,–][U2,U3][–,–][U4,U5][U6,U7][–,–][U8,U9][–,–] | 7 | 3 | 15 |
| 10 | [U1,–][U2,U3][U4,U5][–,–][U6,U7][–,–][U8,U9][U10,–] | 6 | 2 | 15 |
| 11 | [U1,–][U2,U3][U4,U5][U6,–][U7,–][U8,–][U9,U10][U11,–] | 5 | 0 | 15 |
| 12 | [U1,–][U2,U3][U4,U5][U6,–][U7,–][U8,U9][U10,U11][U12,–] | 4 | 0 | 15 |
| 13/14/15 | byes U1,U8,U13 / U1,U14 / U9 (single, mid-bracket) | 3/2/1 | 0 | 15 |
| 16 | 8 full pairs | 0 | 0 | 15 |
| 17 | [U1,–][U2,U3] + 14 single-participant pairs | 15 | 0 | 31 |
| 18/19 | byes U1,U4..U15,U18 (pair [U16,U17]) / byes U1,U4..U7,U10..U16,U19 (pairs [U2,U3],[U8,U9],[U17,U18]) | 14/13 | 0 | 31 |

Bye **placement** is hand-authored and non-standard (n=15: one bye at slot 9; n=17: 15 byes all in round 1),
so the draw is not balanced. `[null,null]` phantoms exist only for n ∈ {5, 9, 10}.

### 2.3 Algorithm

`PertandinganService.js:26-50`:

```
bagan = getTemplateBagan(undian.jumlahPeserta)          # :27  null/undefined possible
mapped = mapMatchups(undian, bagan)                    # :28  "Undian:k" → pesilat_id
sisa = undian.jumlahPeserta; ronde = 1; matchups = mapped
while sisa > 1:                                        # :35
    created = createMatchups(matchups, ronde, …)       # :36  persists rows + child rows
    out += created
    sisa = created.length                              # :40  count of MATCHES just created
    matchups = _.chunk(created, 2)                     # :41  pair adjacent matches
    ronde++                                            # :42
tournament.jadwal_generated = true                     # :46-48
```

`mapMatchups` (`:239-258`): take the substring after `:` (`:245`), then `_.findKey(undian.peserta, v => v ==
nomorUndian)` (`:246-248`, loose `==` so `"3" == 3`); result is a **string** key or `undefined`.

`createMatchups` (`:260-312`): create `pertandingan` with `status="BELUM_DIMULAI"`, tournament, kelas,
`ronde` (`:266-271`); if `ronde == 1` → `jenis="KUALIFIKASI"`, `kualifikasi.merah_id = parseInt(matchup[0])`,
`biru_id = parseInt(matchup[1])` (`:274-279`), and if either is `null`/`NaN` the match is finished
immediately: `pemenang = "BIRU"`/`"MERAH"`, `status="SELESAI"`, `alasan_kemenangan="Menang BYE"` (`:280-290`);
else `jenis="ELIMINASI"`, `eliminasi.pemenang_a_id = matchup[0].pertandingan.id`, `…_b_id = matchup[1]…`
(`:297-303`).

`parseInt(undefined) = NaN` and Lucid persists `NaN` as `NULL` (seeded proof: `kualifikasi.id=11` for
`pertandingan 17` has both ids NULL), so a phantom matchup becomes a `KUALIFIKASI` with both sides null,
`pemenang="BIRU"`, `SELESAI`, `"Menang BYE"`.

### 2.4 Three distinct BYE mechanisms

1. **Generation** (`createMatchups:280-290`): round-1 match with one missing side → `SELESAI`, winner = present
   side, `alasan="Menang BYE"`, no skor, no `data_pertandingan`.
2. **Read-path propagation** (`prosesPertandingan:150-160`): rendering an `ELIMINASI` whose feeder resolves to
   `{isBye:true}` **writes during a GET** — `pemenang="BIRU"/"MERAH"`, `status="SELESAI"` (no `alasan`).
   Seeded proof: `pertandingan 20` = `SELESAI / pemenang BIRU / data NULL`, caused by double-null feeder 17.
   If both sides are byes the first branch wins (`pemenang="BIRU"`) and both payload sides are `{isBye:true}`.
3. **Bracket view** (`getFirstRoundMatchups:433-449`): a team with one null side is immediately its winner.

### 2.5 `ronde`, `jenis`, `nomor_partai`, `nomor_gelanggang`

- `ronde` 1-based (`:270`); final round = `ceil(log2 n)` (2→1, 3–4→2, 5–8→3, 9–16→4, 17–19→5).
- `jenis` = `KUALIFIKASI` iff `ronde == 1` (`:274,297`).
- `nomor_partai` is **never assigned by the generator**; free-text `VARCHAR` set per match by the "Atur" modal
  (`public/js/digisilat-admin.js:480-533`) → `POST …/update-partai` (`JadwalTandingController.js:120-129`).
  Contrast: seni auto-numbers `nomor_penampil` from `nomor_undian` (`JadwalSeniController.js:53`).
  No uniqueness/format check; seeded values `'1','2','3','4','10'` with `'1'` duplicated (rows 12 and 18).
- `nomor_gelanggang` also manual (`:124`); out-of-range values are accepted then hidden by the UI (seeded
  `pertandingan 16` sits on gelanggang 3 while `jumlah_gelanggang=2`).

### 2.6 Flag lifecycle

`jadwal_generated` is written **inside** `generateJadwal`, i.e. once per kelas (`:46-48`). First kelas sets
it; a crash on kelas N leaves the flag true with rows for 1..N−1 (and a half-written kelas N). The guard at
`JadwalTandingController.js:24` then blocks retry and **no route resets the flag** (not even
`reset-gelanggang`). Sidebar visibility depends on it (`layouts/layout.edge:71-86`). The guard's
`return response.route('/')` passes a path where a route **name** is expected → **[inferred]** error.

### 2.7 Fatal generation edge cases (none handled)

| Case | Behaviour |
|---|---|
| kelas with no undian | silently skipped (`:36-53`) |
| undian with 0 peserta (empty draw) | `getTemplateBagan(0)` → `null` (`:53`), then `bagan.matchups` throws (`:28`) → abort |
| 1 or ≥20 peserta | `brackets[n]` undefined → throws (`:60`) |
| fewer `peserta_undian` rows than pesilat | smaller bracket built; extras never appear, no error |
| missing/duplicate `nomor_undian` | `findKey` → `undefined` → `NaN` → treated as BYE; duplicates map two slots to one athlete |
| 2 peserta | works, but the only match is round-1 `KUALIFIKASI` (§5.1) |
| failure mid-way | no transaction, partial rows persist, flag already true |

### 2.8 `getBracketInfo` — second, independent bracket reconstruction

`POST/GET /pertandingan/bracket-info` (`JadwalTandingController.js:142-146`) → `PertandinganService.js:534-589`
returns `{kelas, tournament, undian, pesertaUndian, bagan, teams, bracketData}` for the jQuery-bracket plugin
(`digisilat-admin.js:852-871`). It re-derives teams from the template (`mapUndianToBagan:403-421`) and looks
them up in the DB: round 1 by exact `(merah_id,biru_id)` (`:441,446,453`), later rounds by exact feeder pair
(`:494,498,501`); results are `[skor_merah, skor_biru]` when both non-null else `[1,0]`/`[0,1]` from `pemenang`
(`:461-476,510-525`) — note `skor_merah >= skor_biru ⇒ merah`, so 0–0 is a merah win. Fragility (reachable with
seeded data): a failed lookup `push`es nothing (`:454-478`) so round alignment breaks; `getRoundResult`
dereferences `eliminasi.pertandingan_id` **before** the null check (`:494-495,498-499`) → TypeError; a bye
feeder (`pertandingan_id == null`) hits the same deref; `undian` may be undefined (`:537-538`). Concrete: kelas 3's
draw is U1..U4 = 8,5,7,6 so the template asks `(8,5)`,`(7,6)` while stored rows are `(5,8)`,`(6,7)` → both
lookups fail → empty bracket; kelas 5 reaches the null deref → **[inferred]** 500.

## 3. Jadwal scheduling and gelanggang

### 3.1 Routes / flags

| Route | Action | Effect |
|---|---|---|
| `GET /pertandingan/generate-jadwal` | `generateJadwal` | all matches, all kelas; `jadwal_generated=true` |
| `GET /pertandingan/jadwal/tanding` | `jadwalTanding` | ronde tables + per-gelanggang tables |
| `POST …/jadwal/update-gelanggang` | `updateGelanggang` | `tournament.jumlah_gelanggang` |
| `POST …/jadwal/update-partai` | `updatePartai` | one match's `nomor_gelanggang`+`nomor_partai` |
| `GET …/jadwal/reset-gelanggang` | `resetGelanggang` | count 0, all gelanggang null, all status `BELUM_DIMULAI` |
| `GET/POST …/bracket-info` | `bracketInfo` | JSON bracket (§2.8) |
| `GET …/cetak-jadwal-tanding/all` | `cetakSemuaJadwal` | DOCX (§6.1) |
| `GET …/cetak-jadwal-gelanggang` | `cetakJadwal` | DOCX (§6.1) |

Routes `start/routes.js:85-98,111-112`; **all unauthenticated** (RBAC groups commented at `:20-22,78,81,131`).

### 3.2 No distribution algorithm exists

Generation writes no `nomor_gelanggang` and no `nomor_partai`. After generation the page shows `-` for both
(`jadwal/tanding.edge:61-62`); the operator must select a gelanggang count and then assign every match
individually. There is no round-robin, no per-venue capacity, no automatic numbering.

### 3.3 `jadwalTanding` (`:72-105`)

```
await getInfoRonde(tournament.id)                              # :73 result unused; always null (§8.3.13)
pertandinganList = getPertandinganList({kelas}, id, without_data=true)   # :78
if jumlah_gelanggang > 0: for i in 1..count: gelanggangMap[i] = where(list,{nomor_gelanggang:i})   # :82-86
rondeList = sortBy(uniq(map(list,'ronde')), n => n)            # :89 ascending
rondePertandinganList = [{ronde, pertandinganList}]            # :90-96
render('jadwal.tanding', {kelasList, kelas, rondePertandinganList, gelanggangMap})
```

- `getPertandinganList` (`PertandinganService.js:65-89`) filters `kelas_id` unless
  `kelas ∈ {"all",null,""}` (`:67`) and `nomor_gelanggang` unless falsy or `"not_null"` (`:70`);
  order = raw query order (SQLite insertion order; no `ORDER BY`).
- Rows whose `prosesPertandingan` returns `null` are **dropped entirely** (`:78`): a `KUALIFIKASI` without a
  child row (`:129-131`) or an `ELIMINASI` with an undecided feeder (`:163-165`). Seeded proof: orphan 11.
- The ronde table additionally hides rows where `merah && biru` is false (`jadwal/tanding.edge:59`) ⇒
  **round-1 byes are invisible there**, but shown as "BYE" in the gelanggang tables (`:150-178`).
- `resp.kelas` is a Lucid model instance, not a plain object (`:82`).

### 3.4 `update-gelanggang` / `update-partai` / `reset-gelanggang`

`updateGelanggang:107-118` — `if (!jumlah_gelanggang) redirect` (`:109-111`), then store the posted string and
save (`:114-115`); no distribution, it only enables the per-gelanggang cards (`tanding.edge:108-185`). The form
offers 1..4 (`:198-201`) but any truthy value is accepted; lowering the count orphans higher-numbered matches.
`updatePartai:120-129` sets both fields; unknown id → null deref; `nomor_partai=''` becomes `null` via
`ConvertEmptyStringsToNull` (`:4-14`) and erases the number; the "Atur" button exists only for
`BELUM_DIMULAI` (`tanding.edge:83-88`), so a started match cannot be renumbered until a global reset.
`resetGelanggang:131-140` sets the count to 0 (`:134-135`) then
`update({nomor_gelanggang:null, status:"BELUM_DIMULAI"})` for the whole tournament (`:137`), without clearing
`nomor_partai`, `pemenang`, `skor_*`, `data_pertandingan` or `jadwal_generated`; finished matches lose their
status but keep their winners — advancement still works (it reads `pemenang`), masking the inconsistency until
rekap.

### 3.5 Edge cases

| Situation | Operator sees |
|---|---|
| 0 peserta | no draw → class absent from the schedule; draw exists → whole generation aborts, partial rows committed (§2.7) |
| 1 peserta / ≥20 peserta | generation aborts |
| 3 peserta | 2 round-1 matches (one BYE auto-`SELESAI`), 1 final |
| 5 peserta | 7 rows: 1 bye, 2 real fights, 1 phantom double-bye, 2 semis, 1 final |
| 17–19 peserta | 31 rows, 13–15 byes in round 1 (half the rows are not fights) |
| re-draw after generation | pairings in `kualifikasi` no longer match the draw; bracket views empty/wrong |
| lowered gelanggang count | matches on removed gelanggang vanish from per-gelanggang view |

## 4. Match lifecycle and scoring

### 4.1 Status machine (as implemented)

```
created ──round-1 bye──▶ SELESAI (+pemenang, alasan "Menang BYE")
created ──mulaiPertandingan (no status)──▶ BERJALAN
BERJALAN ──mulaiPertandingan for another match on the same gelanggang──▶ BELUM_DIMULAI
BERJALAN ──"Hentikan Pertandingan" (sends status=BELUM_DIMULAI)──▶ BELUM_DIMULAI
any ──reset-gelanggang──▶ BELUM_DIMULAI
ELIMINASI with a bye feeder ──rendered once!──▶ SELESAI (+pemenang)     # write inside a GET
```

**No code path sets `SELESAI` for a real fight.** The two announcement endpoints store winner/reason/skor/date
and leave `status` untouched (`TandingController.js:80-151`). Seeded rows 12/20 are the only `SELESAI` rows:
20 is explained by the read-path bye, 12 carries a full scoring blob plus `"Menang Teknk"` ⇒ edited/older code.
UI impact: an announced fight keeps showing "Sedang Berjalan" and can be restarted.

### 4.2 `mulaiPertandingan` (`POST /pertandingan/jadwal/mulai-pertandingan`)

`TandingController.js:17-46`:

```
{id, nomor_gelanggang, status} = body
p = Pertandingan.find(id)                                    # :19 no findOrFail
if (!status):                                                # :21
    for other in where({nomor_gelanggang, status:"BERJALAN"}): other.status="BELUM_DIMULAI"   # :26-29
    p.status = "BERJALAN"                                    # :31
else: p.status = status                                      # :34
if (!p.data_pertandingan || isBlank):                        # :39
    p.data_pertandingan = JSON.stringify(getInitDataPertandingan(p))   # :40-42
redirect jadwalTanding                                       # :45
```

- Initialisation calls `getMasterDataPertandingan → prosesPertandingan`, which **can write** (bye propagation)
  and returns `null` for orphans/lookup failures ⇒ `rootPertandingan.merah` throws (`PertandinganService.js:323-330`).
- No guard: a BYE match in `SELESAI` can be "started" (`BERJALAN`, no opponent); a null id throws.
- "Hentikan" is the same endpoint with `status=BELUM_DIMULAI` (`jadwal/tanding.edge:173-175`,
  `tanding/admin.edge:54-56`) ⇒ a cancelled fight is indistinguishable from an unstarted one.
- Two matches can be `BERJALAN` at once on different gelanggang (seeded 16 on gelanggang 3, 18 on 1).

### 4.3 Scoring model

Score state lives only in `data_pertandingan` (JSON text). `getPertandinganData` (`TandingService.js:42-63`):

```
row = Pertandingan.where({id}).first(); obj = JSON.parse(row.data_pertandingan)   # :47
{merah,biru} = getPesertaPertandingan(id, row.jenis)      # :48-50 re-derived from bracket
obj.kelas = Kelas.find(row.kelas_id).toJSON(); obj.nomor_partai = row.nomor_partai  # :52-54
if row.pemenang          obj.pemenang = row.pemenang              # :56
if row.alasan_kemenangan obj.alasan_kemenangan = …                # :57
if row.skor_merah        obj.skor_merah = row.skor_merah          # :58  (0 is falsy ⇒ omitted)
if row.skor_biru         obj.skor_biru = row.skor_biru            # :59
if row.updated_at        obj.updated_at = row.updated_at          # :60
```

Round-1 participants come from `kualifikasi` (`:22-29`), later rounds recurse to each feeder's root
(`:30-38`); a BYE side arrives as `null` (kualifikasi) or `{isBye:true}` (eliminasi). The stored
`merah/biru/kelas/id/ronde` are stale snapshots — only `dewanJuri` (and `ronde`, `hasil_seri`) are
authoritative in the blob.

`dewanJuri` is keyed `"1".."5"`, each `{nama, nomorJuri, penilaian:[…]}`. Entries are created in the browser as
`new DigiSilat.Nilai(sudut, ronde, indikator, nilai, nilaiString)` (`globals.js:98-104`), e.g.
`{"sudut":"merah","ronde":1,"indikator":"+","nilai":3,"nilaiString":3}`.

| Button (`tanding/juri.edge:121-287`) | `nilai` | `nilaiString` | semantics |
|---|---|---|---|
| 1 / 2 / 3 | 1 / 2 / 3 | number | point |
| 1+1 / 1+2 / 1+3 | 2 / 3 / 4 | `"1+1"`/`"1+2"`/`"1+3"` | point (1+3 = takedown) |
| -1 / -2 / -5 / -10 | negative | string | hukuman |

`indikator` (`"+"|"-"`) is never read by the server. Client side (`globals.js:28-58`): `jatuhan` = positive
with `nilaiString == "3" || "1+3"`; `nilaiPoin` = positive non-jatuhan; per-round and grand totals are **net
sums including penalties**. `nilaiString` is numeric for plain buttons and a string for combos — a rewrite
should normalise to `{sudut, ronde, kind: PUNCH|KICK|TAKEDOWN|PENALTY, points, raw}` or keep the raw pair.

### 4.4 Socket writes (semantics; transport in 05 §2-3)

| Event | Service | Semantics |
|---|---|---|
| `get-data-pertandingan` | `getPertandinganData` | read + broadcast `data-pertandingan` to the caller's room (`socket.js:17-21`) |
| `input-skor` | `inputSkor` | `dewanJuri[n].penilaian.push(nilai)` — no validation, no bounds, no dedupe (`TandingService.js:74-78`) |
| `hapus-skor` | `hapusSkor` | remove the **last** entry with strict `n.ronde === ronde && n.sudut === sudut`; `-1` → `null` and no broadcast (`:80-90`, `socket.js:35-36`) |
| `kontrol-ronde` | `kontrolRonde` | clamp to `[1,3]` (`:93-94`), persist `ronde`, return it; broadcast to the room (`socket.js:39-43`) |

`timer-command` is a verbatim echo (`socket.js:45-47`) and timer state is not persisted. All writes are
whole-blob read-modify-write with no locking (see 05 §7.2); `nomorJuri` outside 1..5 throws at
`dewanJuri[n].penilaian` (`:75`).

`skor_merah/skor_biru` are **not** derived from `dewanJuri` by any live path: `getPoinPertandingan`
(`:102-138`, per-judge higher-grand-total wins one vote, ties give none) has **no caller** (grep across
`app/`, `start/`). The official score is whatever the operator typed.

### 4.5 Winner determination

1. **Announcement writes.** `pengumumanPemenang` (`TandingController.js:80-101`): `pemenang =
   sudut.toUpperCase()`, reason verbatim, `tanggal_pertandingan = now('YYYY-MM-DD HH:mm:ss')`, `skor_* =
   parseInt(...)` (`parseInt(undefined)` is `NaN` and the `try/catch` at `:88-96` does not help).
   `pengumumanPemenangBaru` (`:103-151`) lower-cases the reason; for `menang angka` it takes skor from
   `poin_merah/poin_biru` and collects the per-judge tiebreak radios `pemenang_juri_<n>` into
   `data_pertandingan.hasil_seri=[{nomor_juri, pemenang}]` (`:116-131`), while for **every other reason** it
   overwrites skor with a **binary flag** `1/0` or `0/1` (`:136-144`) ⇒ `skor_*` means real points only for
   Menang Angka, and "who won" otherwise. `hasil_seri` is never read server-side (display highlight only,
   `tanding-display.js:90-98`).
2. **Read-derived.** The bracket view recomputes from `skor_*` when both are non-null
   (`PertandinganService.js:461-476,510-525`), which for a 0–0 Menang Angka picks **MERAH** even if BIRU was
   announced.

### 4.6 Propagation to the next match (`findRootPertandingan`)

No explicit advance/write-back. Each `ELIMINASI` stores its two feeder match ids; participants are re-derived
on every read (`PertandinganService.js:173-202`):

```
findRootPertandingan(id):
  p = Pertandingan.find(id); if !p: return null
  if p.jenis == "ELIMINASI":
      e = Eliminasi.where({pertandingan_id: p.id}).first()
      if !e or !e.pemenang_a_id or !e.pemenang_b_id: return null           # :180
      return findRootPertandingan(p.pemenang=="MERAH" ? e.pemenang_a_id    # :182-183
                                : p.pemenang=="BIRU"  ? e.pemenang_b_id : null)
  k = Kualifikasi.where({pertandingan_id: p.id}).first(); if !k: return null
  if !k.merah_id && !k.biru_id: return {isBye:true}                        # :191
  return p.pemenang=="MERAH" ? getPesilatTanding(k.merah_id)               # :193-194
       : p.pemenang=="BIRU"  ? getPesilatTanding(k.biru_id) : null         # :195-196
```

Consequences: (a) **retroactive brackets** — editing an old `pemenang` silently changes later rounds, no
history/guard; (b) a later match is **invisible** until every feeder on the winner path has `pemenang`, even if
the feeder is `SELESAI` (seed: row 13 is `BELUM_DIMULAI` with `pemenang=MERAH`, which is what makes the final
14 resolvable); (c) `getPesilatTanding` returns null for a null id but **throws** for a deleted pesilat
(`PesilatService.js:68-69`: `Pesilat.find(id).then(r => r.toJSON())` → TypeError).

### 4.7 Init vs. accumulated snapshots

Init happens on **start**, not generation (`TandingController.js:39-43`), so unstarted matches have
`data_pertandingan NULL` (seeded 11,15,17,19,20,21). Every socket write persists the *enriched* payload, so the
blob accumulates `updated_at`, `pemenang`, `skor_*`, `hasil_seri` (seeded rows 12/14 contain `updated_at`;
the template does not). A rewrite should split immutable init data from mutable scoring state.

`GET /pertandingan/get-nilai` (`JadwalTandingController.js:283-309`) `JSON.parse`s without a null guard
(`:287`) ⇒ 500 for unstarted matches; it returns every judge whose merah/biru totals are equal **including
0==0** (`:294-304`), so with 2 active judges (seeded row 14) the modal shows three phantom "0-0 seri" judges.

## 5. Rekap

### 5.1 `rekap-juara`

Controller `JadwalTandingController.rekapJuara:148-170`: kelasList = `distinct kelas_id from pertandingan`
(`RekapService.js:130-139`), then per kelas `getRekapJuara`, then
`render('rekap.rekap-juara', {… juaraList: _.sortBy(juaraList, m => {m.kelas.nama})})` (`:164-169`). The
iteratee is a **block body returning `undefined`** (`:168`) ⇒ sorting compares `undefined` for everything ⇒
**no ordering**; rows follow `distinct kelas_id` order (generation order). `kelasList` is passed but unused.

`getRekapJuara` (`RekapService.js:29-128`), entire body in `try/catch → {}`:

```
rondeTertinggi = SELECT DISTINCT ronde … ORDER BY ronde DESC LIMIT 2          # :34-37
if empty: return {}                                                          # :39-41
final = first match of top ronde; semifinal round = second                   # :43-55
e = Eliminasi.where({pertandingan_id: final.id}).first()                     # :60
merahFinal = findRoot(e.pemenang_a_id); biruFinal = findRoot(e.pemenang_b_id)# :61-62
if either null: return {}                                                    # :64-66
final.pemenang == "MERAH" → juara1=merahFinal, juara2=biruFinal              # :69-77
final.pemenang == "BIRU"  → juara1=biruFinal,  juara2=merahFinal             # :78-87
for each semifinal match with an eliminasi child: semifinalis += both findRoot results   # :90-99
for sm in semifinalis: if sm.id not in {merahFinal,biruFinal}: juara3 += sm   # :101-110
return {kelas, tournament, juaraList, juara1, juara2, juara3}
```

Rules/defects:

- Gold/silver = the two finalists ordered by `final.pemenang`; needs `MERAH`/`BIRU`, else no E/P medals.
- Bronze = both **losers** of the semifinal round (no bronze match), derived by removing the finalists from the
  semifinal participants.
- **Bronze only works when the semifinal round is not round 1**: the code requires an `eliminasi` child row
  (`:92`), but round-1 matches are `KUALIFIKASI` and have a `kualifikasi` child ⇒ classes with 3–4
  participants award **no bronze** (`juara3 = []`). Works for n ≥ 5.
- **2-participant class**: `rondeTertinggi[1]` is undefined → `rondeSemiFinal.ronde` throws → `{}`; the view
  then evaluates `juara.rekapJuara.juara3[0]` (`rekap-juara.edge:47,58`) on `undefined` ⇒ **[inferred]** 500
  for the page (no such class in the seeded DB).
- `finalList[0]` assumes exactly one final-round match (duplicates pick the first); a BYE semifinal
  resolves to `{isBye:true}`, `sm.id` is undefined ⇒ skipped ⇒ fewer than 2 bronzes.
- Seeded kelas 3 proves the bronze defect: `juaraList=[Okky(1), Akbar(2)]`, `juara3=[]`.

View: `rekap-juara.edge:22-68`, fixed 4-row block per class (1, 2, 3, 3) in a `rowspan="4"` cell; missing
entries print `-`.

### 5.2 `rekap-medali`

`JadwalTandingController.rekapMedali:172-181` → `RekapService.getRekapMedali:141-244` (**no try/catch**):

```
kelasList = distinct kelas_id from pertandingan                               # :143
kontingenList = select id,nama from kontingen where tournament order by nama asc   # :144-145
rekapList[kontingen_id] = {kontingen, medali: []}                             # :151-157
for kelas: rekapJuara = getRekapJuara(...)
    juara1 → medali += {jenisMedali:"emas",     pesilat:{id,nama}, kelas:pesilat.kelas_id}
    juara2 → "perak"; juara3[] → "perunggu"                                   # :159-200
for kontingen: jumlah = {emas,perak,perunggu,total}; total = sum of counts    # :202-222
    jumlahPerKelas[kelas_id] = countBy(where(medali,{kelas}), 'jenisMedali')  # :223-235
```

Rules: one medal per athlete per class, **no weighting** (`total = emas+perak+perunggu`); **ordering is
kontingen name A→Z** (`:145`) with **no medal ranking and no tie-break** — the view enumerates
`kontingenList` and numbers rows by `loop.index + 1` (`rekap-medali.edge:37-58`). Only classes with at least
one `pertandingan` row appear (`distinct kelas_id`); an orphan row still adds its class. Nothing dedupes, so a
duplicated `juara3` entry yields two bronzes.

**Fatal cross-tournament kontingen**: `rekapList[kontingen_id]` is indexed without an existence check
(`:163-197`). Seeded: gold medalist pesilat 5 (Okky, tournament 5) has `kontingen_id = 5`, whose kontingen
belongs to **tournament 3** and is absent from tournament 5's list ⇒ `rekapList[5].medali.push` throws ⇒
`GET /pertandingan/rekap-medali` is a **guaranteed 500** on the seeded DB (replayed against SQLite).

View: two header rows with one 3-column `E/P/PG` group per class plus `E/P/PG/Total`
(`rekap-medali.edge:19-33`); body reads `rekapList[k.id].jumlahPerKelas[kelas.kelas_id]['emas']` etc.
(`:43-57`) — works because `_.countBy([], …)` returns `{}` (truthy), so `:230-232` always assigns an entry.

### 5.3 `rekap-medali-seni` is broken by construction

`JadwalTandingController.rekapSeni:183-191` renders **`rekap.rekap-medali-seni`**, a view that does not exist
(`resources/views/rekap/` has only juara + medali), and floats `view.render(...)` without returning it
(`:187-190`). Routes `start/routes.js:96-97` (GET+POST). Result: no seni medal recap (view-not-found error or
empty response **[inferred]**). The sidebar never links it (`layouts/layout.edge:103-117`).

### 5.4 `getNilai` (tiebreak helper)

`GET /pertandingan/get-nilai?pertandingan_id=` (`JadwalTandingController.js:283-309`) returns
`{juri_seri:[{nomor_juri, nilai_merah, nilai_biru, hukuman_merah, hukuman_biru}]}` for every judge whose
merah total **equals** the biru total (including 0==0), `hukuman_*` summing only negatives (`:292-303`).
Used only for `Menang Angka` (`public/js/digisilat-admin.js:745-766`); the picks are stored in
`hasil_seri` (`TandingController.js:116-131`) but consumers read `skor_*`, so judge votes are decorative.

## 6. Export / print

| Endpoint | Action | Input | Output |
|---|---|---|---|
| `GET /pertandingan/cetak-jadwal-tanding/all` | `cetakSemuaJadwal:193-234` | `?kelas=` | `jadwal-tanding-<epochMs>.docx` |
| `GET /pertandingan/cetak-jadwal-gelanggang` | `cetakJadwal:236-281` | `?kelas=&nomor_gelanggang=` | `jadwal-tanding-gelanggang -<n>-<epochMs>.docx` |
| `POST /pertandingan/export-pdf` | `TandingController.exportToPdf:153-163` | `printed_url` | PDF stream (**puppeteer**) |
| `POST /undian/export` | `UndianController.exportExcel:147-199` | `id` (undian) | writes `exported/Bagan-<turnamen>-<kelas>-<YYYYMMDDHHmmss>.xlsx`, returns `{filename}` |
| `GET /file/download` | `FileController.download:5-10` | `filename` | `response.attachment(filename)` — arbitrary path, no whitelist **[inferred traversal]** |

### 6.1 DOCX jadwal (easy-template-x — not puppeteer)

Templates read with `fs.readFileSync` relative to the **process CWD** (`JadwalTandingController.js:224,269`),
processed by `new TemplateHandler().process(buffer, data)` (`:225-228,270-275`), sent as
`application/octet-stream` with a manual `Content-disposition` (`:230-233,277-280`). DTO (`:201-218`,
`:245-263`): `{idx?, id, ronde, kelas:kelas.nama, jenis, nomor_partai, kelas_id, nomor_gelanggang,
merah_nama, merah_kontingen, biru_nama, biru_kontingen}` (`'-'` when a side is null). Filter:
`nomor_partai != null && nomor_gelanggang != null` (`:200`) plus `nomor_gelanggang == param` for one venue
(`:244`) ⇒ unnumbered/unassigned matches are **silently dropped**. Sorting (`:219-222`, `:264-267`) — four
successive stable `_.sortBy` calls, so the **last is primary**: `ronde → nomor_gelanggang → nomor_partai →
kelas_id`, i.e. final order `kelas_id, nomor_partai AS STRING ("10" before "2"), nomor_gelanggang, ronde`;
`idx` exists only in `cetakJadwal` (`:243,261`) and is assigned **before** the re-sort, so the "No" column can
be out of order, and a per-venue printout grouped by class is semantically odd. DOCX layouts (verified from
`word/document.xml`): `template-gelanggang-list-all.docx` = one table `Partai | Gelanggang | Kelas | Merah |
Biru | Jenis | Ronde` with `{#pertandinganList}` over `{nomor_partai} {nomor_gelanggang} {kelas} {merah_nama}
({merah_kontingen}) {biru_nama} ({biru_kontingen}) {jenis} {ronde}` and no `{idx}`;
`template-gelanggang-list.docx` = header `Hari, tanggal | GELANGGANG {nomor_gelanggang} | PENYISIHAN |
waktu`, data header `No | Partai | Kelas | Sudut Merah | Sudut Biru | Skor`, `{#jadwalList}` → `{idx}
{nomor_partai} {kelas} {merah_nama} ({merah_kontingen}) {biru_nama} ({biru_kontingen})` with a literal `-`
for Skor — the controller passes a single-element `jadwalList` (`:272-275`), so "Hari, tanggal"/"waktu" are
never filled. Filenames are unquoted and the per-venue one contains a **space**
(`jadwal-tanding-gelanggang -1-…`) ⇒ browsers truncate at the space **[inferred]**.

### 6.2 XLSX undian export (exceljs)

`UndianController.exportExcel` (`:147-199`): `workbook.xlsx.readFile('templates/template-bagan-digisilat.xlsx')`
(`:158-159`), `nameSheet='D_'+n`, `baganSheet='B_'+n` (`:161-162`), missing sheet → `console.log` + `return
null` (no file, no JSON body; `:163-167`), rows > 2 get `B = nama`, `C = kontingen` matched by `A =
nomor_undian` (`:170-177`), all other sheets deleted (`:179-188`), file written under `exported/`, `{filename}`
returned (`:191-198`).

Template anatomy: 98 sheets `B_2..B_50` + `D_2..D_50`. `D_n`: row 1 `A1="Nama Skema"`, `B1="SKEMA n PESERTA"`;
row 2 `A2="No Undian"`, `B2="Nama"`, `C2="Kontingen"`; rows 3..n+2 `A=1..n`, placeholder `Pesilat k` /
`Kontingen k`. `B_n` is the **visual bracket drawing with static labels** (`Pesilat 1`, …) and the code never
writes to it ⇒ the exported bracket sheet is **not personalised**; only the data sheet is. Failure modes:
unsupported n → no response body; stale `peserta_undian` → throw; duplicate `nomor_undian` → wrong name;
missing `exported/` → throw. Client flow: POST `_csrf` then `GET /file/download?filename=…`
(`digisilat-admin.js:780-808`).

### 6.3 PDF (dewan sheet)

`TandingController.exportToPdf:153-163`: `puppeteer.launch({headless:true})`, `setViewport(1645x868)`,
`goto(url,{waitUntil:'networkidle2'})`, `pdf({printBackground:true, landscape:true, scale:0.6})`, sent as
`application/octet-stream` (no filename). `printed_url` comes from the form (`tanding/dewan.edge:387-390`,
filled at `tanding-admin.js:104-109` as `location.href + "?for_printed=1"`) ⇒ **SSRF**: any URL is fetched;
the flag only hides the buttons (`dewan.edge:380-391`). Only puppeteer use in the tanding area — jadwal prints
are DOCX, not PDF.

## 7. `data-pertandingan` payload (field by field)

Emitted after `get-data-pertandingan`, `input-skor`, `hapus-skor`
(`socket.js:20,28,36`) to `room = "<query.type>-<query.pertandinganId>"` (`:12-14`), i.e. every page of that
match (dewan/juri/display/timer). Transport/room details: `docs/audit/05-realtime.md`.

```
{
  id:                number,          // JSON snapshot id; NOT re-read from DB (can be stale)
  ronde:             1|2|3,           // SCORING round (§1.2); from JSON, never from the row
  merah: Pesilat|null|{isBye:true},  biru: Pesilat|null|{isBye:true},   // re-derived (:49-50)
  kelas:             Kelas,            // full row (:52-53)
  nomor_partai:      string|null,      // re-read (:54)
  pemenang?:         "MERAH"|"BIRU",   // DB value only when truthy (:56); else JSON sentinel "-"
  alasan_kemenangan?: string,          // free text, when truthy (:57)
  skor_merah?: number, skor_biru?: number,   // only when truthy — 0 is OMITTED (:58-59)
  updated_at?:       string,           // DB row updated_at, when truthy (:60)
  dewanJuri: { "1": {nama, nomorJuri:1, penilaian:[Penilaian,…]}, … "5": {…} },
  hasil_seri?: [ { nomor_juri: "1".."5", pemenang: "merah"|"biru" } ]   // after Menang Angka only
}

Pesilat   = {id, created_at, updated_at, nama, kontingen_id, kelas_id, tournament_id,
             kelas:{id,created_at,updated_at,nama,tournament_id},
             kontingen:{id,created_at,updated_at,nama,tournament_id}}      // PesilatService.js:66-75
Penilaian = {sudut:"merah"|"biru", ronde:1|2|3, indikator:"+"|"-",
             nilai:number, nilaiString:number|string}                      // e.g. {nilai:4,nilaiString:"1+3"}
```

Traps:

- `merah`/`biru` may be `null` and the clients do not guard: `tanding-admin.js:75-78` and
  `tanding-display.js:29-33` dereference `.nama` (JS error, blank page), `tanding/juri.edge:59-62` prints
  "undefined". The admin/gelanggang tables do guard (`tanding/admin.edge:37-48`).
- The sentinel `pemenang="-"` is **truthy** ⇒ `tanding-display.js:134` enters the winner branch, matches
  neither side, and calls `renderPoin(undefined, undefined)` → 0-0.
- `skor_*` double meaning (real points vs. 1/0 win flag) is visible: `tanding-display.js:137` prints them as the
  big score once a winner exists.
- Derived display fields are **all computed client-side**, none emitted: per-judge per-round/grand totals and
  the `poin`/`minus`/`jatuhan`/`nilaiPoin` buckets (`globals.js:16-96`); judge-vote score
  `poinMerah/poinBiru` = number of judges with a higher **grand total** (`globals.js:59-79`,
  `tanding-display.js:118-131`); round highlight (`tanding-display.js:16-25,133`); winner and per-judge glow
  (`:64-72,90-98`); dewan sheet fields (kelas, partai, names, `updated_at` date, winner block,
  `tanding-admin.js:60-102`); juri sheet for its own `nomorJuri` (`tanding-juri.js:4-55`); timer's `ronde`
  counter (`tanding-timer.js:7-15,38-41`).

## 8. Invariants, bugs, quirks — and what the rewrite should do

Legend: **[P]** preserve, **[F]** fix (UI impact noted), **[D]** product decision.

### 8.1 Bracket integrity

| # | Finding | Ref | Decision |
|---|---|---|---|
| 8.1.1 | `pertandingan` has no draw/bracket FK, so a re-draw cannot be detected | `PertandinganService.js:260-312` | **[F]** add `bracket`/`draw_version`; keep history |
| 8.1.2 | Re-draw after generation desyncs `nomor_undian` from `kualifikasi`; both bracket views wrong/empty (verified in seed) | `UndianController.js:136-140`, `PertandinganService.js:441-453` | **[F]** block draw once generated; UI: draw button disabled |
| 8.1.3 | Orphan `pertandingan` (no child row) is invisible everywhere but keeps its class in rekap | `:129-131`; seeded row 11 | **[F]** transactional generation |
| 8.1.4 | `[null,null]` phantom matches become `SELESAI/"BIRU"/"Menang BYE"` | `:280-290`; seeded row 17 | **[D]** don't materialise matches with no participant (changes visible match counts) |
| 8.1.5 | Template supports only 2..19; 20+ entrants impossible | `:52-63`, `settings.TEMPLATE_BAGAN` | **[F]** algorithmic bracket (`nextPow2`, standard byes); changes bye placement |
| 8.1.6/7 | Bye placement arbitrary (n=15 bye at 9; n=17 has 15 byes); no seeding — `nomor_undian` is the shuffled position and `draw_count` is decorative | template; `UndianService.js:26-34,106-114` | **[P]** random draw, expose `draw_count`; **[F]** standard bye placement |

### 8.2 Scheduling

| # | Finding | Ref | Decision |
|---|---|---|---|
| 8.2.1 | No auto distribution across gelanggang, no auto `nomor_partai` | §2.5, §3.2 | **[F]** auto-number + round-robin per venue with manual override |
| 8.2.2 | `nomor_partai VARCHAR`, sorted as string (`"10"<"2"`) | migration `:10`; `:221,266` | **[F]** integer + numeric sort (DOCX row order changes) |
| 8.2.3 | Four chained `sortBy` ⇒ `kelas_id` primary, `ronde` least significant | `:219-222,264-267` | **[F]** single explicit key |
| 8.2.4 | `idx` assigned before sorting | `:243,261` | **[F]** assign after |
| 8.2.5 | Out-of-range `nomor_gelanggang` disappears from venue view | `:82-86`; seeded row 16 | **[F]** validate; add "unassigned" bucket |
| 8.2.6 | Lowering `jumlah_gelanggang` silently orphans matches | `:107-118` | **[F]** warn/renumber |
| 8.2.7 | `reset-gelanggang` wipes all statuses but keeps winners/scores/flag | `:131-140` | **[F]** split reset-assignments from reset-results; rename buttons |
| 8.2.8 | `jadwal_generated` set per kelas ⇒ partial generation looks complete; no reset route | `PertandinganService.js:46-48`; `:24` | **[F]** set once after all succeed, in a transaction |
| 8.2.9/10 | Guard redirects to `response.route('/')` (path vs name); print drops unnumbered/unassigned matches | `:25`, `:200,244` | **[F]** redirect to jadwal; **[P]** print + warn with skipped list |

### 8.3 Lifecycle / scoring

| # | Finding | Ref | Decision |
|---|---|---|---|
| 8.3.1 | `SELESAI` never set for a real fight; next start resets previous to `BELUM_DIMULAI` | §4.1 | **[F]** finish on announcement, separate "cancel"; jadwal gains a finished state |
| 8.3.2 | BYE auto-completion writes during a GET | `:150-160` | **[F]** resolve byes at generation |
| 8.3.3 | Winner propagation derived retroactively from `pemenang`; editing an old result rewrites later rounds | §4.6 | **[F]** persist an advance/result record; cascade-invalidate |
| 8.3.4 | No `sudut`/`alasan` validation; default select text can be stored as winner ("PILIH SUDUT") | `TandingController.js:84,107` | **[F]** server-side enum validation |
| 8.3.5 | Reason casing differs per endpoint; typo in data (`"Menang Teknk"`) | §1.4 | **[F]** canonical enum + label map + data migration |
| 8.3.6 | Non-`Menang Angka` wins overwrite `skor_*` with `1/0` | `TandingController.js:136-144` | **[F]** separate points from winner; display currently shows 1/0 |
| 8.3.7 | `skor_* = 0` dropped from the payload (truthiness) | `TandingService.js:58-59` | **[F]** null-check |
| 8.3.8 | Bracket view recomputes winner from `skor_*` (`>=` ⇒ merah), disagreeing with `pemenang` on 0-0 | `:461-476,510-525` | **[F]** use `pemenang`; bracket colours change for drawn wins |
| 8.3.9 | Rounds hard-capped at 3, judges hard-coded at 5 | `TandingService.js:93-94,108`; template | **[D]** configurable |
| 8.3.10 | `hapus-skor` deletes the newest matching entry blindly; entries have no ids | `:80-90` | **[F]** score ids / explicit undo |
| 8.3.11 | Whole-blob read-modify-write ⇒ lost updates with concurrent juri | `:65-72` | **[F]** normalised rows or optimistic version (05 §7.2) |
| 8.3.12 | `getPoinPertandingan` (judge-vote computation) is dead; official skor is hand-entered | `:102-138` | **[D]** compute + allow override (modal prefill) |
| 8.3.13 | `getInfoRonde` is a no-op (`if (!len < 1)` always falsy ⇒ `return null`) and its caller ignores it | `TandingService.js:159-172`; `:73` | **[F]** delete or implement |
| 8.3.14 | JSON initialised on start; unstarted matches have none; `/get-nilai` 500s on them | `TandingController.js:39-43`; `:287` | **[F]** init at generation / lazy create |
| 8.3.15 | `mulaiPertandingan` doesn't guard byes/finished/orphans and null-crashes on bad id | `TandingController.js:19-36` | **[F]** validate transitions |

### 8.4 Rekap and other

| # | Finding | Ref | Decision |
|---|---|---|---|
| 8.4.1 | No ranking/tie-break; rows alphabetical; `total` = plain medal sum | `RekapService.js:144-145,210-222` | **[F]** rank emas→perak→perunggu→name (medal table order changes) |
| 8.4.2 | No bronze for 3–4 participant classes (semifinal round has no `eliminasi` row) | `:90-99` | **[F]** derive bronze from semifinal feeders |
| 8.4.3 | 2-participant class ⇒ `{}` ⇒ view indexes `juara3[0]` of undefined | `:43`; `rekap-juara.edge:47` | **[F]** return empty arrays; guard view |
| 8.4.4 | Cross-tournament `kontingen_id` crashes rekap-medali (seeded DB does exactly this) | `:163-197` | **[F]** FK validation + orphan bucket; page currently 500s |
| 8.4.5 | Classes without matches absent; orphan rows add classes | `:133,143` | **[D]** "all classes" vs "classes with matches" |
| 8.4.6 | `rekap-medali-seni` renders a missing view and doesn't return the promise | `JadwalTandingController.js:183-191` | **[F]** implement or delete route |
| 8.4.7 | `juaraList` sort iteratee broken (`m => {m.kelas.nama}`) | `:168` | **[F]** trivial |
| 8.4.8 | All competition endpoints unauthenticated (RBAC groups commented) | `routes.js:20-22,78,81,131` | **[F]** see 01 |
| 8.4.9 | `undian.is_locked` missing in the live DB; lock button 500s and protects nothing | §1.5 | **[F]** |
| 8.4.10 | `pengumumanPemenangBaru` redirects to a form field the views render empty (`{{url}}` not in render data) ⇒ saved then **[inferred]** error page | `TandingController.js:149`; `dewan.edge:404`; `partials/pengumuman.edge:12` | **[F]** redirect server-side |
| 8.4.11 | `getPertandinganSeniList` returns the unenriched list (seni, adjacent) | `PertandinganService.js:110-117` | **[F]** |

## 9. Domain rules to test a reimplementation against

1. `totalMatches(n) = 2^ceil(log2(max(n,2))) − 1`; `byes(n) = slots − n` (legacy template, n ∈ 2..19).
2. Round numbering 1-based; round 1 = `KUALIFIKASI` referencing two **pesilat**; rounds ≥ 2 = `ELIMINASI`
   referencing two **matches** (a = first of the pair, b = second).
3. A match's participants are the winners of its two feeders; an undecided feeder makes the match unresolved
   (currently also invisible).
4. `pemenang ∈ {MERAH, BIRU, null}` — no draws. A bye awards the present side and stores
   `alasan_kemenangan = "Menang BYE"`.
5. Scoring: ≤ 3 rounds, exactly 5 judges; entry `{sudut, ronde, indikator, nilai, nilaiString}`; per-judge
   per-round total = sum of `nilai` (penalties negative); per-judge winner = higher **grand** total (tie ⇒ no
   vote); match score = judges won 0..5, but legacy stores an operator-entered number. The scoring `ronde` is
   clamped to 1..3 and independent of the bracket round.
6. Champion = final's `pemenang`; runner-up = other finalist; bronze = both semifinal losers (legacy only for
   n ≥ 5).
7. Medal table: 1 gold + 1 silver + 2 bronze per class; per-kontingen counts; `total = E+P+B`; ordering must be
   defined by the rewrite (legacy = alphabetical, no tie-break).
8. Print: only matches with both `nomor_partai` and `nomor_gelanggang`; legacy order =
   `kelas_id, nomor_partai(string), nomor_gelanggang, ronde`. Draw: random permutation, `nomor_undian` =
   1-based position, byes decided by fixed template positions.

Scoring unit-test vectors:

- Merah per-judge totals `[5,5,4,6,3]` vs Biru `[4,4,6,6,3]` ⇒ 2 voters each + 1 tie ⇒ score 2–2 (no winner).
- `{nilai:4, nilaiString:"1+3"}` is one 4-point takedown, not two entries.
- `hapus-skor` twice removes the two most recent (juri, ronde, sudut) entries; `kontrol-ronde` 0→1, 4→3.

## 10. Seeded-DB scenarios

Active tournament = **5 "Pra Porda 2021"** (`is_active=1`, `jadwal_generated=1`, `jumlah_gelanggang=2`,
`jadwal_seni_generated=1`, `jumlah_pool=2`). Only kelas 3 "A Putra" (4 draw slots) and kelas 5 "B Putra"
(5 slots) have matches; all 11 `pertandingan` rows belong to tournament 5.

### 10.1 Rows

| id | jenis | ronde | child row | status | pemenang | alasan | skor | gel | partai | blob |
|---|---|---|---|---|---|---|---|---|---|---|
| 11 | – | 1 | **none (orphan)** | BELUM_DIMULAI | – | – | – | – | – | NULL |
| 12 | KUALIFIKASI | 1 | merah 5, biru 8 | **SELESAI** | MERAH | "Menang Teknk" | – | – | '1' | 6253 B |
| 13 | KUALIFIKASI | 1 | merah 6, biru 7 | BELUM_DIMULAI | MERAH | – | – | – | '2' | 1371 B |
| 14 | ELIMINASI | 2 | a=12, b=13 | BELUM_DIMULAI | MERAH | "Menang Angka" | 0-0 | 1 | '10' | 3555 B |
| 15 | KUALIFIKASI | 1 | merah 11, biru null | BELUM_DIMULAI | MERAH | – | – | – | – | NULL |
| 16 | KUALIFIKASI | 1 | merah 12, biru 10 | **BERJALAN** | MERAH | – | – | 3 | – | 997 B |
| 17 | KUALIFIKASI | 1 | null, null (phantom) | BELUM_DIMULAI | MERAH | – | – | – | – | NULL |
| 18 | KUALIFIKASI | 1 | merah 13, biru 9 | **BERJALAN** | MERAH | "Menang Mutlak" | 0-0 | 1 | '4' | 6253 B |
| 19 | ELIMINASI | 2 | a=15, b=16 | BELUM_DIMULAI | BIRU | – | – | – | – | NULL |
| 20 | ELIMINASI | 2 | a=17, b=18 | **SELESAI** | BIRU | – | – | – | – | NULL |
| 21 | ELIMINASI | 3 | a=19, b=20 | BELUM_DIMULAI | – | – | – | – | – | NULL |

Draw: undian 1 (kelas 3, `draw_count=12`) nomor→pesilat `1→8, 2→5, 3→7, 4→6`; undian 2 (kelas 5,
`draw_count=7`) `1→10, 2→9, 3→11, 4→12, 5→13`.

### 10.2 What each anomaly proves

- **Draw/bracket desync + orphan**: kelas 3 (4 players) should hold 3 rows but has 4 (orphan 11, which never
  renders but keeps kelas 3 in rekap lists). Template n=4 expects `(8,5)`,`(7,6)`; stored are `(5,8)`,`(6,7)`
  ⇒ the draw was re-run after generation (`draw_count=12`).
- **Read-path bye write**: row 20 = `SELESAI/BIRU/data NULL` with no announcement, from rendering it while
  feeder 17 is a double-null kualifikasi. **Status is decorative**: row 13 is `BELUM_DIMULAI` yet resolves
  final 14 (because `pemenang=MERAH`), and rows 16/18 are `BERJALAN` while 19/20 are already decided.
- **Copied scoring blob**: rows 12 and 18 share an identical 6253-byte blob (26/21/22/4/0 entries; totals
  53/38/34/10/0) although row 18's participants are `Abdullah Hosea (13)` vs `Surya Widian (9)`; the live page
  shows the right names (re-derived) but the judge entries belong to another fight. Row 14 (kelas-3 final) has
  entries only for judges 1 and 2, so `get-nilai` returns five seri judges (three 0==0).
- **Scheduling artefacts**: row 16 sits on gelanggang 3 while `jumlah_gelanggang=2` (missing from both venue
  cards, present in the ronde table); rows 12 and 18 both have partai `'1'`, and `'10'` sorts before `'2'`.
- **Rekap**: kelas 3's gold medalist (pesilat 5, Okky) has `kontingen_id=5`, a kontingen of tournament 3 absent
  from tournament 5's list ⇒ `rekapList[5]` undefined ⇒ rekap-medali throws. Rekap-juara gives kelas 3
  `juara1=Okky, juara2=Akbar, juara3=[]` (bronze defect) and kelas 5 only a bronze (final 21 unplayed;
  semifinal "losers" are pesilat 11 and `{isBye}`, which is skipped).
- **Bracket rendering / migration drift**: kelas 3 lookups reversed ⇒ empty `results[0]`; kelas 5 hits the
  `getRoundResult` null deref (§2.8). `undian.is_locked` is absent, so locking a draw fails in this DB.

## 11. Rewrite notes

- **Target model**: `tournament → kelas → peserta → draw → draw_slot(nomor_undian) → match(round,
  bracket_position, feeder_a, feeder_b, jenis, nomor_partai, gelanggang, status, pemenang, alasan)` plus
  normalised `score_entry(match_id, juri, round, side, kind, points, raw_label)`, with rounds/judges/bye policy
  configurable. Buys: unique partai numbering, transactional generation, real bracket recomputation, sane
  medal/tie logic.
- **Performance**: `getPertandinganList` is N+1 (1 kelas + 1 child + recursive feeder walk + 2 pesilat + 2
  kontingen per match); `cetakSemuaJadwal` over a full tournament issues thousands of queries. Select the
  bracket in 1–3 joins instead.
- **Delete, don't port**: `getPoinPertandingan` (`TandingService.js:102-138`), `getInfoRonde` (`:159-172`),
  `app/DTO/RespPertandingan.js`, `AlasanKemenangan`, `PertandinganStatus` (unless adopted), the static
  `TEMPLATE_BAGAN` JSON dependency, and the unreferenced `templates/Bagan.xlsx` and
  `templates/template-bagan-digisilat-3.xlsx` (grep-verified: only `template-bagan-digisilat.xlsx` and the two
  gelanggang DOCX are used).
- **Keep verbatim**: the `data-pertandingan` keys consumed by the operator pages (`dewanJuri`, `penilaian`,
  `ronde`, `pemenang`, `skor_*`, `kelas`, `nomor_partai`, `merah`, `biru`, `hasil_seri`, `updated_at`), the
  DOCX tag names, the reason strings, and `nomor_gelanggang`/`nomor_partai` semantics.
