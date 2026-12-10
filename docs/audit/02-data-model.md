# 02 — Data-Layer Audit (DigiSilat, AdonisJS 4.1 / Lucid 6 / SQLite)

* Repo: `/home/agent/digisilat-adonis`, branch `rewrite`, HEAD `5ab4049` ("Update Readme.md for project description", 2022-06-09).
* Stack: AdonisJS 4.1.0 (`package.json:4`), `@adonisjs/lucid ^6.1.3` (`package.json:27`), `sqlite3 ^5.0.2` (`package.json:38`), Edge templates, socket.io 4.
* DB: `database/digisilat.sqlite` (committed to git, 147 456 bytes, 36 pages × 4096, UTF-8, `user_version=0`).
* Method: all 26 migration files read in filename-timestamp order; `sqlite3 .schema`, `PRAGMA table_info/foreign_key_list/index_list/foreign_key_check/integrity_check`, `json_each/json_extract` over the JSON columns; every model, enum, DTO, service, controller, `start/socket.js`, `database/query-update1.sql`, `database/factory.js` read. Read-only audit; only this file was written.

---

## 0. Executive summary

1. **The committed `.sqlite` is one migration behind HEAD.** `database/migrations/1624810777842_kunci_undian_schema.js` (`undian.is_locked`) is **not** in `adonis_schema` and the column does not exist. `UndianController.kunciUndian` (`app/Controllers/Http/UndianController.js:201-208`) and both undian views already write/read `is_locked`, so the lock feature is broken against the committed DB.
2. **Foreign keys are declared but never enforced.** No `PRAGMA foreign_keys = ON` exists anywhere in the repo; the live file reports `pragma foreign_keys = 0`. `PRAGMA foreign_key_check` shows 6 dangling rows, all pointing at `tournament_id = 3`, a tournament that no longer exists.
3. **Two JSON blobs are the real domain model.** `pertandingan.data_pertandingan` is a denormalized snapshot (pesilat + kelas + kontingen + 5 juri × score list) that is read-modify-written as a whole by socket handlers; `pertandingan_seni.data_pertandingan` is a per-`jenis` (TUNGGAL/GANDA/REGU) score tree. Neither column is validated, versioned, or locked.
4. **Templates live in a `settings` key/value table with no writer in the codebase.** `TEMPLATE_BAGAN` and `TEMPLATE_TANDING` rows were inserted out-of-band; a clean migrate produces an empty `settings` table and both bracket generation (`PertandinganService:55-57`) and match start (`TandingService:141-142`) throw.
5. **Enum files do not match the data.** `PertandinganStatus` says `SEMENTARA_BERJALAN`, the DB and runtime dictionary use `BERJALAN`; `AlasanKemenangan` says `MENANG_ANGKA`, the DB stores `'Menang Angka'`, `'Menang Mutlak'`, `'Menang Teknk'` (sic). `KategoriType` and `AlasanKemenangan` are dead code.
6. **Live data is dirty but small** (≈ 180 rows total): orphan tournament ids, NULL timestamps, cross-tournament `kontingen_id`, one `pesilat_seni` per regu team instead of `anggota_seni`, one `pertandingan` with `jenis = NULL`, duplicated JSON payloads, and a `TEMPLATE_BAGAN` that stops at 19 participants while `query-update1.sql` would extend it to 50 (with 6 malformed brackets).

---

## 1. Migration inventory (chronological, by filename timestamp)

`batch` values are the real values recorded in `adonis_schema` in the live file (`SELECT id,name,batch,migration_time FROM adonis_schema ORDER BY id`). Note `id=34` is missing (a migration was recorded and later rolled back; ids run 12–33, 35–37).

| # | Migration file | Live batch | What it creates / alters | Still effective? |
|---|---|---|---|---|
| 1 | `database/migrations/1503248427885_user.js` | 1 | `users` table + 2 unique indexes (`:8-14`) | yes (empty table) |
| 2 | `database/migrations/1615670775941_tournament_schema.js` | 1 | `tournament` (nama, tempat, waktu, is_active, logo_1, logo_2) (`:8-17`) | yes |
| 3 | `database/migrations/1615670814714_kelas_schema.js` | 1 | `kelas` + FK tournament CASCADE/CASCADE (`:8-14`) | yes |
| 4 | `database/migrations/1615670824786_kategori_seni_schema.js` | 1 | `kategori_seni` + FK tournament CASCADE/CASCADE (`:8-14`) | yes |
| 5 | `database/migrations/1615670834989_kontingen_schema.js` | 1 | `kontingen` + FK tournament CASCADE/CASCADE (`:8-14`) | yes |
| 6 | `database/migrations/1615670843690_jabatan_schema.js` | 1 | `jabatan` + FK tournament CASCADE/CASCADE (`:8-14`) | yes |
| 7 | `database/migrations/1615670896975_pesilat_schema.js` | 1 | `pesilat` + FKs kontingen/kelas (NO ACTION) + tournament CASCADE (`:8-16`) | yes |
| 8 | `database/migrations/1615670900585_pesilat_seni_schema.js` | 1 | `pesilat_seni` + FKs kategori_seni/kontingen/tournament (`:8-15`) | yes |
| 9 | `database/migrations/1615670907127_official_schema.js` | 1 | `officials` + FKs kontingen/jabatan/tournament (`:8-16`) | yes |
| 10 | `database/migrations/1615670949712_setting_schema.js` | 1 | `settings` with only `id` + timestamps (`:8-11`) | superseded by #15 |
| 11 | `database/migrations/1615672715293_anggota_seni_schema.js` | 1 | `anggota_seni` + FK pesilat_seni (`:8-13`) | yes (empty table) |
| 12 | `database/migrations/1615793726380_add_peserta_seni_schema.js` | 2 | `ALTER pesilat_seni ADD nama` (`:8-10`) | yes |
| 13 | `database/migrations/1615817213762_undian_schema.js` | 3 | `undian` (type, tournament_id, kelas_id, kategori_seni_id, draw_count) (`:8-16`) | yes |
| 14 | `database/migrations/1615817232746_peserta_undian_schema.js` | 3 | `peserta_undian` + 3 FKs (`:8-15`) | yes |
| 15 | `database/migrations/1615829127948_add_setting_type_schema.js` | 3 | `ALTER settings ADD setting_type NOT NULL, setting_value TEXT` (`:8-11`) | yes |
| 16 | `database/migrations/1615900985682_tournament_schema.js` | 4 | `ALTER tournament ADD jadwal_generated bool default 0` (`:8-11`) | yes |
| 17 | `database/migrations/1616170012060_pertandingan_schema.js` | 5 | `pertandingan` base columns + data_pertandingan TEXT (`:8-21`) | yes |
| 18 | `database/migrations/1616170025585_kualifikasi_schema.js` | 5 | `kualifikasi` (merah_id, biru_id, pertandingan_id) (`:8-14`) | yes |
| 19 | `database/migrations/1616170035611_eliminasi_schema.js` | 5 | `eliminasi` (pertandingan_id, pemenang_a_id, pemenang_b_id — all → pertandingan) (`:8-14`) | yes |
| 20 | `database/migrations/1616183693084_pertandingan_schema.js` | 6 | `ALTER pertandingan ADD jenis` (`:8-11`) | yes |
| 21 | `database/migrations/1616224477478_tournament_schema.js` | 7 | `ALTER tournament ADD jumlah_gelanggang` (`:8-10`) | yes |
| 22 | `database/migrations/1616224556903_add_gelanggang_schema.js` | 7 | `ALTER pertandingan ADD nomor_gelanggang, nomor_partai` (`:8-11`) | yes |
| 23 | `database/migrations/1620995291202_pertandingan_seni_schema.js` | 8 | `pertandingan_seni` (11 columns + 4 FKs) (`:8-22`) | yes |
| 24 | `database/migrations/1620997650597_add_jadwal_seni_schema.js` | 9 | `ALTER tournament ADD jadwal_seni_generated, jumlah_pool` (`:8-11`) | yes |
| 25 | `database/migrations/1624632403415_add_jenis_seni_schema.js` | 10 | `ALTER kategori_seni ADD jenis` (`:8-10`) | yes |
| 26 | `database/migrations/1624810777842_kunci_undian_schema.js` | **never run** | `ALTER undian ADD is_locked bool default 0` (`:8-11`) | **not applied to live DB** |

Contradictions / superseded bits found while reading migrations:

* **#10 vs #15**: `settings` is first created with only `id/created_at/updated_at`; the domain columns arrive 10 files later (`setting_type NOT NULL`). A fresh `migration:run` reproduces this, but `setting_type` is `NOT NULL` with **no default** — inserting settings rows without `setting_type` was only safe because the table was empty.
* **#12** `down()` would `dropColumn('nama')` from `pesilat_seni`; fine, but **#25 `down()` targets the wrong table**: `this.table('add_jenis_senis', ...)` (`database/migrations/1624632403415_add_jenis_seni_schema.js:14`) instead of `kategori_seni`, so a rollback of #25 fails/loses nothing.
* **#16, #21, #24** add `boolean` columns with `defaultTo(0)` and no `notNullable()`, unlike `tournament.is_active` which is **not null**. Net effect: `jadwal_generated`/`jadwal_seni_generated` are nullable and are `NULL` only if explicitly reset.
* **#13** `undian` declares **no** `onDelete/onUpdate` on its three FKs (they are `NO ACTION`), unlike the class tables which cascade on tournament — inconsistent with the rest of the schema.
* Column order in the live DB differs from a "clean" read of the migrations because SQLite `ALTER TABLE … ADD COLUMN` always appends: e.g. `pesilat_seni.nama` is last, `tournament`'s four later columns come after `logo_2`, `settings.setting_type/value` after `updated_at`. Semantically identical.

---

## 2. Final effective schema (live `database/digisilat.sqlite`)

Conventions produced by Lucid 6 + `sqlite3`:

* `table.increments()` → `"id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT` (also creates a `sqlite_sequence` row). All PKs are `id`; there are **no natural keys** anywhere.
* `table.string(x)` → `varchar(x)` (default length 255); `table.text()` → `TEXT`; `table.integer()`/`increments()` → `INTEGER`; `table.boolean()` → `boolean` (SQLite stores integers `0`/`1`); `table.datetime()` → `datetime` (text storage).
* `table.timestamps()` → `created_at datetime NULL`, `updated_at datetime NULL` (no default; Lucid writes them from JS).
* Declared length limits are **not enforced** by SQLite (type affinity only).
* Only `users` has indexes (two unique). No other index, trigger, view, or CHECK constraint exists: `SELECT type,name,sql FROM sqlite_master WHERE type IN ('index','trigger','view')` returns only `users_username_unique`, `users_email_unique`.
* `PRAGMA foreign_keys = 0` in the file; all FK clauses are metadata only.

### 2.1 `users` — base create `database/migrations/1503248427885_user.js:8-14`

| Column | Declared type | Null | Default | Notes |
|---|---|---|---|---|
| id | INTEGER | NOT NULL | – | PK AUTOINCREMENT |
| username | varchar(80) | NOT NULL | – | `:10`; unique index `users_username_unique` |
| email | varchar(254) | NOT NULL | – | `:11`; unique index `users_email_unique` |
| password | varchar(60) | NOT NULL | – | `:12`; bcrypt hash length |
| created_at | datetime | NULL | – | `:13` |
| updated_at | datetime | NULL | – | `:13` |

FKs: none. Live rows: **0**. No `tokens` table (Lucid's api/jwt auth would need one); login routes are commented out (`start/routes.js:20`).

### 2.2 `tournament` — base `database/migrations/1615670775941_tournament_schema.js:8-17`, later ALTERs

| Column | Declared type | Null | Default | Added/changed by |
|---|---|---|---|---|
| id | INTEGER | NOT NULL | – | `1615670775941:9` |
| created_at | datetime | NULL | – | `1615670775941:10` |
| updated_at | datetime | NULL | – | `1615670775941:10` |
| nama | varchar(255) | NOT NULL | – | `1615670775941:11` |
| tempat | varchar(255) | NULL | – | `1615670775941:12` (free text, e.g. `'Jakarta '` with trailing space) |
| waktu | varchar(255) | NULL | – | `1615670775941:13` (free text date range, **not** a datetime) |
| is_active | boolean | NOT NULL | `'0'` | `1615670775941:14` |
| logo_1 | TEXT | NULL | – | `1615670775941:15` (URL path) |
| logo_2 | TEXT | NULL | – | `1615670775941:16` (URL path) |
| jadwal_generated | boolean | NULL | `'0'` | `1615900985682:10` |
| jumlah_gelanggang | INTEGER | NULL | – | `1616224477478:9` |
| jadwal_seni_generated | boolean | NULL | `'0'` | `1620997650597:10` |
| jumlah_pool | INTEGER | NULL | – | `1620997650597:11` |

FKs: none. No unique/partial index enforcing "at most one active tournament" even though `TournamentHelper` assumes it.

### 2.3 `kelas` — `database/migrations/1615670814714_kelas_schema.js:8-14`

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | INTEGER | NOT NULL | – | PK |
| created_at / updated_at | datetime | NULL | – | `:10` |
| nama | varchar(255) | NOT NULL | – | `:11` |
| tournament_id | INTEGER | NULL | – | `:12-13` → `tournament.id` **ON DELETE CASCADE ON UPDATE CASCADE** |

No unique(`tournament_id`,`nama`).

### 2.4 `kategori_seni` — base `database/migrations/1615670824786_kategori_seni_schema.js:8-14`, ALTER `1624632403415:9`

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | INTEGER | NOT NULL | – | PK |
| created_at / updated_at | datetime | NULL | – | `:10` |
| nama | varchar(255) | NOT NULL | – | `:11` |
| tournament_id | INTEGER | NULL | – | `:12-13` → tournament CASCADE/CASCADE |
| jenis | varchar(255) | NULL | – | added `1624632403415:9`; values `TUNGGAL`/`GANDA`/`REGU`; **nullable**, no CHECK |

### 2.5 `kontingen` — `database/migrations/1615670834989_kontingen_schema.js:8-14`

`id` PK; `created_at/updated_at datetime NULL`; `nama varchar(255) NOT NULL`; `tournament_id INTEGER NULL → tournament.id CASCADE/CASCADE`. No unique(`tournament_id`,`nama`) — duplicates exist across tournaments by design (`Sulawesi Selatan` appears in tournaments 3, 5, 10).

### 2.6 `jabatan` — `database/migrations/1615670843690_jabatan_schema.js:8-14`

`id` PK; timestamps; `nama varchar(255) NOT NULL`; `tournament_id INTEGER NULL → tournament.id CASCADE/CASCADE`. No unique. Live values: `Manager`, `Manajer`, `Pelatih`, `Official` (spelling drift).

### 2.7 `pesilat` — `database/migrations/1615670896975_pesilat_schema.js:8-16`

| Column | Type | Null | Default | FK / action |
|---|---|---|---|---|
| id | INTEGER | NOT NULL | – | PK |
| created_at / updated_at | datetime | NULL | – | – |
| nama | varchar(255) | NOT NULL | – | – |
| kontingen_id | INTEGER | NULL | – | `:12` → `kontingen.id` **NO ACTION / NO ACTION** |
| kelas_id | INTEGER | NULL | – | `:13` → `kelas.id` **NO ACTION** |
| tournament_id | INTEGER | NULL | – | `:14-15` → `tournament.id` **CASCADE/CASCADE** |

No unique(`tournament_id`,`kelas_id`); the same person may be entered twice.

### 2.8 `pesilat_seni` — base `database/migrations/1615670900585_pesilat_seni_schema.js:8-15`, ALTER `1615793726380:9`

| Column | Type | Null | Default | FK / action |
|---|---|---|---|---|
| id | INTEGER | NOT NULL | – | PK |
| created_at / updated_at | datetime | NULL | – | – |
| kategori_seni_id | INTEGER | NULL | – | `:11` → `kategori_seni.id` NO ACTION |
| kontingen_id | INTEGER | NULL | – | `:12` → `kontingen.id` NO ACTION |
| tournament_id | INTEGER | NULL | – | `:13-14` → `tournament.id` CASCADE/CASCADE |
| nama | varchar(255) | **NULL** | – | added `1615793726380:9` (appended at end) |

### 2.9 `officials` — `database/migrations/1615670907127_official_schema.js:8-16`

`id` PK; timestamps; `nama varchar(255) NOT NULL`; `kontingen_id → kontingen.id` NO ACTION; `jabatan_id → jabatan.id` NO ACTION; `tournament_id → tournament.id` CASCADE/CASCADE. Table name is plural while every sibling is singular.

### 2.10 `settings` — base `1615670949712:8-11`, ALTER `1615829127948:9-10`

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | INTEGER | NOT NULL | – | PK |
| created_at / updated_at | datetime | NULL | – | never written in live data (NULL) |
| setting_type | varchar(255) | **NOT NULL** | – | `:9`; no unique index |
| setting_value | TEXT | NULL | – | `:10`; holds JSON |

No `tournament_id`: templates are global. `Setting.findBy('setting_type', …)` therefore returns the first of any duplicates.

### 2.11 `anggota_seni` — `database/migrations/1615672715293_anggota_seni_schema.js:8-13`

`id` PK; timestamps; `nama varchar(255) NOT NULL`; `pesilat_seni_id INTEGER NULL → pesilat_seni.id` NO ACTION. **Live rows: 0** — regu member names are instead stored in `pesilat_seni.nama` (one row per regu entry), so this table is dead weight today.

### 2.12 `undian` — `database/migrations/1615817213762_undian_schema.js:8-16` (+ unapplied `1624810777842:9`)

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | INTEGER | NOT NULL | – | PK |
| created_at / updated_at | datetime | NULL | – | – |
| type | varchar(255) | NULL | – | `:11`; live `'tanding'`, `'seni'` (lower-case) |
| tournament_id | INTEGER | NULL | – | `:12` → tournament NO ACTION |
| kelas_id | INTEGER | NULL | – | `:13` → kelas NO ACTION (tanding rows only) |
| kategori_seni_id | INTEGER | NULL | – | `:14` → kategori_seni NO ACTION (seni rows only) |
| draw_count | INTEGER | NOT NULL | `'0'` | `:15`; incremented on every re-draw |
| ~~is_locked~~ | ~~boolean~~ | – | – | **absent in live DB**; migration `1624810777842` never run |

No CHECK that exactly one of `kelas_id`/`kategori_seni_id` is set, and no unique(`tournament_id`,`kelas_id`) / (`tournament_id`,`kategori_seni_id`).

### 2.13 `peserta_undian` — `database/migrations/1615817232746_peserta_undian_schema.js:8-15`

| Column | Type | Null | Default | FK |
|---|---|---|---|---|
| id | INTEGER | NOT NULL | – | PK |
| created_at / updated_at | datetime | NULL | – | – |
| undian_id | INTEGER | NULL | – | `:11` → undian NO ACTION |
| pesilat_id | INTEGER | NULL | – | `:12` → pesilat NO ACTION (tanding) |
| pesilat_seni_id | INTEGER | NULL | – | `:13` → pesilat_seni NO ACTION (seni) |
| nomor_undian | INTEGER | NOT NULL | – | `:14` |

No unique(`undian_id`,`nomor_undian`) and no CHECK "exactly one of pesilat_id/pesilat_seni_id".

### 2.14 `pertandingan` — base `1616170012060:8-21`, ALTERs `1616183693084:10`, `1616224556903:9-10`

| Column | Type | Null | Default | Added by / FK |
|---|---|---|---|---|
| id | INTEGER | NOT NULL | – | `1616170012060:9` PK |
| created_at / updated_at | datetime | NULL | – | `:10` |
| tanggal_pertandingan | datetime | NULL | – | `:11` (text `YYYY-MM-DD HH:mm:ss`) |
| skor_merah | INTEGER | NULL | – | `:12` |
| skor_biru | INTEGER | NULL | – | `:13` |
| pemenang | varchar(255) | NULL | – | `:14`; `'MERAH'`/`'BIRU'`/`'-'`/NULL |
| alasan_kemenangan | varchar(255) | NULL | – | `:15`; free text |
| status | varchar(255) | NULL | – | `:16`; `BELUM_DIMULAI`/`BERJALAN`/`SELESAI` |
| tournament_id | INTEGER | NULL | – | `:17` → tournament NO ACTION |
| kelas_id | INTEGER | NULL | – | `:18` → kelas NO ACTION |
| ronde | INTEGER | NULL | – | `:19`; 1 = kualifikasi, 2 = semifinal, 3 = final |
| data_pertandingan | TEXT | NULL | – | `:20`; JSON |
| jenis | varchar(255) | NULL | – | `1616183693084:10`; `KUALIFIKASI`/`ELIMINASI` |
| nomor_gelanggang | INTEGER | NULL | – | `1616224556903:9` |
| nomor_partai | varchar(255) | NULL | – | `1616224556903:10`; numeric text |

### 2.15 `kualifikasi` — `database/migrations/1616170025585_kualifikasi_schema.js:8-14`

| Column | Type | Null | Default | FK |
|---|---|---|---|---|
| id | INTEGER | NOT NULL | – | PK |
| created_at / updated_at | datetime | NULL | – | – |
| merah_id | INTEGER | NULL | – | `:11` → **pesilat.id** NO ACTION (pesilat id, NULL = BYE) |
| biru_id | INTEGER | NULL | – | `:12` → **pesilat.id** NO ACTION |
| pertandingan_id | INTEGER | NULL | – | `:13` → pertandingan.id NO ACTION |

No unique on `pertandingan_id` (should be 1:1).

### 2.16 `eliminasi` — `database/migrations/1616170035611_eliminasi_schema.js:8-14`

| Column | Type | Null | Default | FK |
|---|---|---|---|---|
| id | INTEGER | NOT NULL | – | PK |
| created_at / updated_at | datetime | NULL | – | – |
| pertandingan_id | INTEGER | NULL | – | `:11` → pertandingan.id NO ACTION |
| pemenang_a_id | INTEGER | NULL | – | `:12` → **pertandingan.id** (not pesilat!) NO ACTION |
| pemenang_b_id | INTEGER | NULL | – | `:13` → **pertandingan.id** NO ACTION |

Naming hazard: `pemenang_*_id` stores the child match id that produces the red/blue finalist, while `kualifikasi.merah_id/biru_id` stores pesilat ids.

### 2.17 `pertandingan_seni` — `database/migrations/1620995291202_pertandingan_seni_schema.js:8-22`

| Column | Type | Null | Default | Added by / FK |
|---|---|---|---|---|
| id | INTEGER | NOT NULL | – | `:9` PK |
| created_at / updated_at | datetime | NULL | – | `:10` |
| tanggal_pertandingan | datetime | NULL | – | `:11` |
| skor_akhir | varchar(255) | NULL | – | `:12`; numeric score written into a text column |
| diskualifikasi | boolean | NULL | `'0'` | `:13`; stored integer |
| status | varchar(255) | NULL | – | `:14` |
| tournament_id | INTEGER | NULL | – | `:15` → tournament NO ACTION |
| kategori_id | INTEGER | NULL | – | `:16` → **kategori_seni.id** NO ACTION (name differs from `kategori_seni_id` used elsewhere) |
| data_pertandingan | TEXT | NULL | – | `:17`; JSON |
| nomor_pool | INTEGER | NULL | – | `:18` |
| peserta_undian_id | INTEGER | NULL | – | `:19` → peserta_undian NO ACTION |
| nomor_penampil | varchar(255) | NULL | – | `:20`; numeric text |
| pesilat_seni_id | INTEGER | NULL | – | `:21` → pesilat_seni NO ACTION |

No unique(`tournament_id`,`kategori_id`,`pesilat_seni_id`) — regenerating the schedule duplicates rows.

### 2.18 `adonis_schema` (framework, not in repo)

```
CREATE TABLE `adonis_schema` (`id` integer not null primary key autoincrement,
  `name` varchar(255), `batch` integer, `migration_time` datetime default CURRENT_TIMESTAMP);
```
25 rows, sequence at 37, `id=34` hole. This is the only table with a column default evaluated by SQLite (`CURRENT_TIMESTAMP`).

---

## 3. Migration-defined schema vs the actual `.sqlite` file

`PRAGMA table_info`, `index_list`, `foreign_key_list` were compared column-by-column with the union of all 26 migrations.

| Difference | Detail | Impact |
|---|---|---|
| **`undian.is_locked` missing** | Migration `1624810777842_kunci_undian_schema.js:8-11` is on disk but has no `adonis_schema` row (`SELECT name FROM adonis_schema WHERE name LIKE '%kunci%'` → empty). `PRAGMA table_info('undian')` ends at `draw_count`. | `undian.is_locked` is referenced by `UndianController.js:206` (`undian.is_locked = true` → SQLite error *no column named is_locked* on save), `resources/views/undian/tanding.edge:26,44`, `resources/views/undian/seni.edge:27,42`. Edge is tolerant (`@if(undian.is_locked == true)` → undefined), the save is not. |
| Column order | Four tables have ALTER-added columns at the end (`pesilat_seni.nama`; `tournament` 4 cols; `settings` 2 cols; `pertandingan` 3 cols) instead of an interleaved order. | Cosmetic only; `SELECT *` positional consumers (none in the codebase) would notice. |
| Migration bookkeeping | 26 files vs 25 `adonis_schema` rows; batch numbers 1–10; `id=34` hole. | `adonis migration:status` would list one pending migration. |
| `tokens` table | Lucid auth (`config/auth.js:68-94`) expects a token store for the `api` scheme and `User.tokens()` points at a non-existent `App/Models/Token`; no migration creates it. | Auth is dead code; `users` is empty. Nobody logs in today. |
| Everything else | All declared columns, nullability, defaults, FK targets, ON DELETE/UPDATE actions and the two unique indexes match the migrations exactly. `PRAGMA integrity_check` → `ok`. | – |

Live `PRAGMA foreign_key_check` (FK enforcement off, but the parent rows can still be inspected):

```
table          rowid  parent        fkid
kontingen          5  tournament       0
kontingen          6  tournament       0
officials          1  tournament       0
kategori_seni      3  tournament       0
jabatan            1  tournament       0
pesilat            3  tournament       0
```

All six point at `tournament_id = 3`, which does not exist (live tournaments are 5, 6, 10). Actual data therefore contains cross-tournament references that a strict FK build would reject on import.

---

## 4. ORM model definitions (Lucid 6)

Every model extends `use('Model')`, uses the default primary key `id` and Lucid's default timestamps (`created_at`, `updated_at`). No model customises `primaryKey`, `connection`, `hidden`, `visible`, `compute`, `getters`, or `setters`. **The only hook in the codebase is `User.boot`'s `beforeSave` bcrypt hash** (`app/Models/User.js:10-22`). There are no eager loads anywhere: `grep` for `.with(`/`.load(` in `app/` returns nothing — all "joins" are manual `find()` calls, i.e. N+1 by construction.

| Model | Table | Table source | Relations declared | Real FK column | Used by |
|---|---|---|---|---|---|
| `app/Models/User.js` | `users` (pluralised default; no getter) | implicit | `tokens() hasMany('App/Models/Token')` (`:34-36`, model file absent) | – | only `config/auth.js:70,89`; no controller |
| `Tournament` | `tournament` | explicit `:7-9` | none | – | `TournamentService`, `PertandinganService`, `RekapService`, `JadwalSeniController`, `TournamentController`, `TournamentHelper` |
| `Kelas` | `kelas` | explicit `:7-9` | `tournament() belongsTo` (`:11-13`) | `tournament_id` ✔ | `PertandinganService`, `TandingService`, `UndianService`, `KategoriService`, `PesilatService`, `RekapService`, `JadwalTandingController`, `UndianController`, `PesertaController`, `TournamentController` |
| `KategoriSeni` | `kategori_seni` | explicit `:7-9` | `tournament()` belongsTo (`:10-12`) | `tournament_id` ✔ | `SeniService`, `PertandinganService`, `UndianService`, `KategoriService`, `PesilatService`, `RekapService`, `JadwalSeniController`, `UndianController`, `PesertaController`, `KategoriController`, `TournamentController` |
| `Kontingen` | `kontingen` | explicit `:7-9` | `tournament()` belongsTo (`:11-13`) | `tournament_id` ✔ | same families as Kelas |
| `Jabatan` | `jabatan` | explicit `:7-9` | `tournament()` belongsTo (`:10-12`) | `tournament_id` ✔ | `KategoriService`, `PesilatService`, `PesertaController` |
| `Pesilat` | `pesilat` | explicit `:8-10` | `kontingen() belongsTo` (`:12-14`), `kelas() belongsTo` (`:15-17`), `tournament() belongsTo` (`:18-20`) | all ✔ | `PesilatService`, `UndianService`, `PesertaController`, `TournamentController`, `UndianController` |
| `PesilatSeni` | `pesilat_seni` | explicit `:7-9` | `anggota() hasMany('App/Models/AnggotaSeni')` (`:10-12`), `tournament() belongsTo` (`:13-15`), `kontingen() hasOne('App/Models/Kontingen')` (`:16-18`) | `anggota` would need `anggota_seni.pesilat_seni_id` ✔; **`kontingen() hasOne` is inverted** (would look for `kontingen.pesilat_seni_id`) | `PesilatService`, `UndianService`, `PertandinganService`, `RekapService`, `PesertaController`, `TournamentController`, `UndianController` |
| `Official` | `officials` (pluralised default, no getter) | implicit | `tournament() belongsTo` (`:7-9`), `kontingen() hasOne` (`:10-12`) | `tournament_id` ✔; **`kontingen()` inverted** (should be `belongsTo`) | `PesilatService`, `PesertaController` |
| `AnggotaSeni` | `anggota_seni` | explicit `:7-9` | `pesertaSeni() belongsTo('App/Models/PesilatSeni')` (`:11-13`) | declared column is `pesilat_seni_id`; relation name suggests `peserta_seni_id` → at best works only if Lucid derives the FK from the related model name; **no code calls this relation**, table empty | nothing (only `PesilatSeni.anggota`) |
| `Setting` | `settings` (pluralised default) | implicit | `tournament()` belongsTo (`:7-9`) — column doesn't exist | none | `UndianController`, `PertandinganService`, `TandingService` (never the relation) |
| `Undian` | `undian` | explicit `:7-9` | none | – | `UndianService`, `PertandinganService`, `RekapService`, `JadwalTandingController`, `JadwalSeniController`, `UndianController` |
| `PesertaUndian` | `peserta_undian` | explicit `:7-9` | none | – | `UndianService`, `JadwalTandingController`, `JadwalSeniController`, `UndianController` |
| `Pertandingan` | `pertandingan` | explicit `:7-9` | none | – | `PertandinganService`, `TandingService`, `RekapService`, `TandingController`, `JadwalTandingController` |
| `PertandinganSeni` | `pertandingan_seni` | explicit `:7-9` | none | – | `SeniService`, `PertandinganService`, `RekapService`, `SeniController`, `JadwalSeniController` |
| `Kualifikasi` | `kualifikasi` | explicit `:7-9` | none | – | `PertandinganService`, `TandingService`, `RekapService` |
| `Eliminasi` | `eliminasi` | explicit `:7-9` | none | – | `PertandinganService`, `TandingService`, `RekapService` |

Notes that matter for a rewrite:

* **Relationships are decorative.** No service uses `belongsTo/hasMany/hasOne`; they fetch with `Model.find()` and assign ad-hoc properties (`PesilatService.getPesilatTanding` `:66-75`, `getPesilatSeni` `:77-86`, `PesilatService:12-64`). Two relations are declared backwards (`Official.kontingen`, `PesilatSeni.kontingen` — `hasOne`), one has a suspicious FK name (`AnggotaSeni.pesertaSeni`), and `User.tokens` points at a class that doesn't exist. If the rewrite keeps relation names, fix directions/FKs explicitly.
* **`NoTimestamp` trait** (`app/Models/Traits/NoTimestamp.js:3-14`) registers `createdAtColumn`/`updatedAtColumn` getters returning `null`, which makes Lucid skip writing timestamps for that model. **It is never applied** (`grep -rn NoTimestamp app start` → only the definition). So timestamps are active on every model, and a clean implementation should keep writing `created_at`/`updated_at` for compatibility (rows written through the UI have them; see §7 null counts).
* **`User` boot hook** hashes `password` with `Hash` (bcrypt, `config/hash.js`) on `beforeSave` when `dirty.password`. Relevant only if auth is resurrected.
* **Default table naming** is used by `User`, `Official`, `Setting` (Lucid pluralisation: users/officials/settings). The rest hard-code `table` to match the singular migration names. A generator that pluralises everything would rename 13 tables and change the JSON/serialised payloads only if table names leak into output (they don't) — but SQL in `database/query-update1.sql` and `RekapService` uses literal names.
* **Bulk insert caveat**: `Kontingen.createMany`/`Kelas.createMany`/`KategoriSeni.createMany` (`app/Controllers/Http/TournamentController.js:102-104`) bypass per-row `save()`; the live rows they produced have `created_at/updated_at = NULL`, while rows created through UI `save()` have both. Do not infer creation order from `created_at`.

---

## 5. Enums

All five files are plain objects in `app/Enums/` (no TS, no `enum` semantics, no validation).

### 5.1 `app/Enums/AlasanKemenangan.js:1-6`
| Key | Value | Meaning | Reality |
|---|---|---|---|
| `MENANG_ANGKA` | `'MENANG_ANGKA'` | win on points | **Unused** (`grep` → only the file). DB stores `'Menang Angka'` (one row), `'Menang Mutlak'` (one), `'Menang Teknk'` (one, typo of "Teknik"), NULL (8). `PertandinganService.createMatchups:283,288` also writes `'Menang BYE'`, which never survives in live data. |

### 5.2 `app/Enums/KategoriType.js:1-8`
| Key | Value | Meaning | Usage |
|---|---|---|---|
| `KONTINGEN` | `'KONTINGEN'` | contingent master list | unused; `KategoriService.getKategoriFactory` (`:47-55`) hard-codes the same four strings and `KategoriService.getKategoriTypes` (`:57-68`) returns only `KONTINGEN`/`KELAS`, while `TournamentService.getKategoriTypes` (`:68-88`) returns all four with display names. |
| `KELAS` | `'KELAS'` | weight/age class | idem |
| `SENI` | `'SENI'` | artistic category | idem |
| `JABATAN` | `'JABATAN'` | official position | idem |

### 5.3 `app/Enums/PertandinganStatus.js:1-6`
| Key | Value | Meaning | Reality |
|---|---|---|---|
| `BELUM_DIMULAI` | `'BELUM_DIMULAI'` | not started | used by `JadwalSeniController.js:8,49`; DB value exists |
| `SEMENTARA_BERJALAN` | `'SEMENTARA_BERJALAN'` | running | **never used and never stored.** The real running value is `'BERJALAN'`, written in `TandingController.js:24,31,54`, `SeniController.js:58`, `PertandinganService.getPertandinganStatus:210-213`, DB (2 rows) |
| `SELESAI` | `'SELESAI'` | finished | DB value exists |

The user-facing labels live in a second, separate dictionary inside `PertandinganService.getPertandinganStatus` (`:204-221`): `BELUM_DIMULAI→"Belum Dimulai"`, `BERJALAN→"Sedang Berjalan"`, `SELESAI→"Selesai"`. This function returns `undefined` for unknown status, and callers do `resp.status.name` → crash for a stray value.

### 5.4 `app/Enums/SeniHalaman.js:1-25`
| Key | `name` | `label` | Meaning |
|---|---|---|---|
| `DEWAN` | `DEWAN` | `Dewan Pertandingan` | referee-council screen (`resources/views/seni/{tunggal,ganda,regu}/dewan.edge`) |
| `DISPLAY` | `DISPLAY` | `Display Pertandingan` | public scoreboard |
| `JURI` | `JURI` | `Juri Pertandingan` | judge input screen |
| `TIMER` | `TIMER` | `Timer Pertandingan` | timer screen |

Exported as `{ map: SeniHalaman, list: <values> }` (built with `underscore.values`). Used by `SeniController.js:7,24` to render the admin page's screen links; URL is `seni/pool/:nomor_pool/:halaman` (`start/routes.js:128-129`), and the view chosen is `seni.${tipeSeni}.${halaman}` (`SeniController.js:35`).

### 5.5 `app/Enums/TandingHalaman.js:1-26`
Identical four values/labels to `SeniHalaman.js` (duplicated file, only the constant name differs). Used by `TandingController.js:9,59`; URL `tanding/gelanggang/:nomor_gelanggang/:halaman` (`start/routes.js:118-119`) → `tanding.${halaman}`.

### 5.6 Values that exist in the data but in **no** enum
* `pertandingan.jenis`: `'KUALIFIKASI'`, `'ELIMINASI'` (+ NULL in one row).
* `kategori_seni.jenis`: `'TUNGGAL'`, `'GANDA'`, `'REGU'` (populated by form `resources/views/kategori/create_seni.edge:26-28`, and by `KategoriController.manualUpdateKategori:72-90` / `TournamentController.seed:87-97` via name sniffing).
* `undian.type`: `'tanding'`, `'seni'` (lower-case).
* `pertandingan.pemenang`: `'MERAH'`, `'BIRU'`, `'-'`.
* `settings.setting_type`: `'TEMPLATE_BAGAN'`, `'TEMPLATE_TANDING'`.

---

## 6. DTOs and the exact JSON payloads

### 6.1 `app/DTO/seed_data.json` (4 719 bytes) — used by the seed endpoint only

Top-level keys and shapes (all strings are Indonesian province / class names):

| Key | Lines | Type | Count | Shape |
|---|---|---|---|---|
| `kontingen` | `:2-37` | `string[]` | 34 | province names (`"Aceh"` … `"Sumatera Utara"`) |
| `kelas` | `:38-61` | `string[]` | 22 | `"A Putra"` … `"K Putri"` (11 male then 11 female, `A`–`K`) |
| `kategori_seni` | `:62-69` | `string[]` | 6 | `"Tunggal Putra"`, `"Ganda Putra"`, `"Regu Putra"`, `"Tunggal Putri"`, `"Ganda Putri"`, `"Regu Putri"` |
| `peserta` | `:70-136` | `{nama, kelas, kontingen}[]` | 13 | `{"nama":"Okky Muharia","kelas":"A Putra","kontingen":"Sulawesi Selatan"}` etc. |
| `peserta_seni` | `:137-228` | `{nama, kategori_seni, kontingen}[]` | 20 | `{"nama":"Hafizh Anjani","kategori_seni":"Tunggal Putra","kontingen":"Sulawesi Selatan"}` etc., many with `" 2"`, `" 3"` suffixes |

Consumed by `TournamentController.seed` (`app/Controllers/Http/TournamentController.js:13,75-140`): it maps kontingen/kelas/kategori into rows, derives `jenis` from the category name (`:87-97`), inserts them via `createMany` inside a transaction (`:100-105`), then loops `peserta`/`peserta_seni` doing name-based lookups (`:108-109,121-122`) and `save()`. Bugs to preserve/repair: the `catch` references undefined `e` (`:134`), the two `_.each(async …)` loops are not awaited (`:107,120`), and lookups are case-sensitive exact-name matches (so duplicates across tournaments are ambiguous only if unscoped — they are scoped here).

### 6.2 `app/DTO/pertandingan_{seni,ganda,regu}.json` — first-start templates

Loaded at `app/Services/SeniService.js:10-12` and chosen by `getTipeSeni(kategori_id)` (`PertandinganService.js:384-401`, which first sniffs `kategori.nama` then overrides with `kategori.jenis`).

* `app/DTO/pertandingan_seni.json` (1 147 B) and `app/DTO/pertandingan_regu.json` (1 147 B) are **byte-identical** (verified by `diff`); both are the TUNGGAL/REGU template.
* `app/DTO/pertandingan_ganda.json` (2 552 B) is the GANDA template.

Common top-level keys of all three: `id` (number, placeholder `1`), `kategori` (`{}` placeholder), `pesilat` (`{}` placeholder), `dewanJuri` (map keyed by the **strings** `"1"`…`"5"`), `nomor_pool` (`"1"` string), `nomor_penampil` (`"1"` string).

TUNGGAL/REGU juri entry (`app/DTO/pertandingan_seni.json:5-15`):
```json
{"nama":"","nomorJuri":1,"daftarNilai":[],"pengurangan":[],"hukuman":[],"kemantapan":0}
```
GANDA juri entry (`app/DTO/pertandingan_ganda.json:7-22`):
```json
{"nama":"","nomorJuri":1,
 "nilaiHukuman":{"keluar-garis":0,"senjata-jatuh":0,"senjata-tidak-jatuh":0,
                 "senjata-diluar-arena":0,"senjata-tidak-sesuai":0,"w-5":0,"w-10":0},
 "nilaiSerangBela":0,"nilaiKemantapan":0,"nilaiPenghayatan":0}
```
`SeniService.getInitDataPertandinganSeni` (`:46-69`) then fills the master data and, for TUNGGAL/REGU, replaces `daftarNilai` with server-side constants: 14 jurus for tunggal (`:71-83`: `7,6,5,7,6,8,11,7,6,12,6,5,5,9`) and 12 for regu (`:85-97`: `9,9,10,9,7,8,9,11,9,4,8,7`), each as `{nomorJurus, jumlahNilai}`.

### 6.3 `settings.TEMPLATE_TANDING` — same shape as `pertandingan.data_pertandingan` init

The live value (1 146 B, `settings.id = 2`) is a **frozen example row**: `id: 12`, `ronde: 3`, `merah` = pesilat 5 snapshot, `biru` = pesilat 8, `kelas` = kelas 3, `pemenang: "-"`, `dewanJuri` with five empty `penilaian` arrays, `nomor_partai: "1"`. It is the minified twin of `templates/init_data_pertandingan.json` (1 661 B, pretty-printed, not referenced by any code). At match start `TandingService.getInitDataPertandingan` (`:140-144`) parses it and `setupInitData` (`:146-157`) overwrites `id`, `nomor_partai`, `ronde`, `merah`, `biru`, `kelas`.

### 6.4 `settings.TEMPLATE_BAGAN` — bracket templates (3 701 B live, 22 005 B in the SQL file)

```json
{"brackets":{"<jumlahPeserta>":{"jumlah":<n>,"data":{"teams":[["Undian:<nomor>",null],...],"results":[]}}}}
```
`teams` is an array of first-round slots, each a `[red, blue]` pair where an entry is either `"Undian:<nomor_undian>"` or `null` (BYE). Number of pairs = next power of two / 2 for n ≥ 5 (e.g. n=5..8 → 4 pairs; n=9..16 → 8; n=17..30 → 16; n=31..50 → 32), but n=2 → 1, n=3/4 → 2. `data.results` is always `[]` here; `PertandinganService.getBracketInfo:560-575` builds the runtime results separately. Consumers: `PertandinganService.getTemplateBagan:52-63` (indexes by participant count and returns `{jumlahPeserta, matchups}`) and `UndianController.{tanding,seni,bagan}:63,130,143` (passes the raw string to the view for client-side bagan rendering).

### 6.5 `pertandingan.data_pertandingan` — exact shape (TANDING)

Produced by `TandingService.getInitDataPertandingan`/`setupInitData` (`:140-157`) and mutated on every score change. Live variants prove the writer is `setPertandinganData` (`TandingService.js:65-72`) serialising the object returned by `getPertandinganData` (`:42-63`), which re-attaches fields only `if` truthy.

Top level:

| Field | Type | Meaning / source |
|---|---|---|
| `id` | number | `pertandingan.id` (`TandingService.js:149`, `PertandinganService.js:325`) |
| `nomor_partai` | string | DB `nomor_partai` (varchar; `"1"`, `"10"`) |
| `ronde` | number | 1..3, mirrored in DB; also mutated by `kontrolRonde:92-100` |
| `merah` | object | pesilat snapshot (below) or `"BYE"` transiently (`PertandinganService.js:133-136` then overwritten) |
| `biru` | object | idem |
| `kelas` | object | `kelas` row snapshot `{id, created_at, updated_at, nama, tournament_id}` |
| `pemenang` | string | literal `"-"` from template; replaced by DB `pemenang` only when truthy in `getPertandinganData:56`. Live JSON always `"-"` |
| `dewanJuri` | object | map `"1"`…`"5"` → `{nama, nomorJuri, penilaian:[Nilai]}` |
| `updated_at` | string? | **optional/sporadic**: copied from DB `updated_at` (`:60`), only present in row 14 |
| `alasan_kemenangan` | string? | optional, copied when DB non-null (`:57`); absent in all live rows |
| `skor_merah` / `skor_biru` | number? | optional, copied when non-null (`:58-59`); absent in live rows |
| `hasil_seri` | array? | written only by `TandingController.pengumumanPemenangBaru:129-131`, `[{nomor_juri, pemenang}]`; not present in live rows |

Pesilat snapshot (same for `merah`, `biru`, and each `kelas`/`kontingen` inside):
```json
{"id":6,"created_at":null,"updated_at":null,"nama":"Akbar Riahdita",
 "kontingen_id":12,"kelas_id":3,"tournament_id":5,
 "kelas":{"id":3,"created_at":"2021-03-15 14:31:43","updated_at":"2021-03-15 14:31:43","nama":"A Putra","tournament_id":5},
 "kontingen":{"id":12,"created_at":null,"updated_at":null,"nama":"DKI Jakarta","tournament_id":5}}
```
`Nilai` entry (client constructor `public/pertandingan/common/model.js:43-49`, emitted from `public/pertandingan/assets/js/modul/tanding-juri.js:75-82`):
```json
{"sudut":"merah","ronde":2,"indikator":"+","nilai":1,"nilaiString":1}
```
`indikator` is `"+"` or `"-"`; `nilai` is a signed integer (+1,+2,+3, −1,−2,−5, `4` for combo); `nilaiString` is **number or string** (`"1+1"`, `"1+2"`, `"1+3"`) — a union type that must survive the rewrite. `dewanJuri` keys are strings, and server code indexes them as `dewanJuri[i.toString()]` (`SeniService.js:198,203`; `TandingService.js:112`).

Live example, row 13 (`pertandingan.data_pertandingan`, 1 371 chars, trimmed):
```json
{"id":13,"ronde":1,
 "merah":{"id":6,...},"biru":{"id":7,...},"kelas":{"id":3,...},
 "pemenang":"-",
 "dewanJuri":{"1":{"nama":"","nomorJuri":1,"penilaian":[
     {"sudut":"merah","ronde":2,"indikator":"+","nilai":1,"nilaiString":1},
     {"sudut":"merah","ronde":1,"indikator":"+","nilai":1,"nilaiString":1},
     {"sudut":"biru","ronde":1,"indikator":"+","nilai":3,"nilaiString":3}]},
   "2":{"nama":"","nomorJuri":2,"penilaian":[]}, ... "5":{...}},
 "nomor_partai":"2"}
```

### 6.6 `pertandingan_seni.data_pertandingan` — exact shape (SENI)

Built by `SeniService.getInitDataPertandinganSeni` (`:46-69`) on top of `PertandinganService.getMasterDataPertandinganSeni` (`:342-363`):

```json
{"id":4,"nomor_pool":2,"nomor_penampil":"1",
 "pesilat":{...PesilatSeni+anggota+kontingen...},
 "kategori":{...kategori_seni row...},
 "tanggal_pertandingan":null,"skor_akhir":"","diskualifikasi":false,
 "dewanJuri":{"1":<juri>,"2":<juri>,"3":<juri>,"4":<juri>,"5":<juri>}}
```
`dewanJuri` entry by `jenis`:
* TUNGGAL / REGU — `{nama, nomorJuri, daftarNilai:[{nomorJurus,jumlahNilai}], pengurangan:[{nomorJurus,nilai}], hukuman:[{kategori,nilai}], kemantapan:number, diskualifikasi?:boolean}` (the last is added by `SeniService.setDiskualifikasi:126-130`; `daftarNilai` is replaced by the server templates; `hukuman` values are `-5`/`-10` per `public/pertandingan/assets/js/modul/tunggal-juri.js:138-143`, categories `keluar-garis | salah-pakaian | mengeluarkan-suara | senjata-lepas | w-5 | w-10`).
* GANDA — `{nama, nomorJuri, nilaiHukuman:{keluar-garis, senjata-jatuh, senjata-tidak-jatuh, senjata-diluar-arena, senjata-tidak-sesuai, w-5, w-10}, nilaiSerangBela, nilaiKemantapan, nilaiPenghayatan}` (counters incremented by `SeniService.inputSkorHukumanGanda:306-314`).

`skor_akhir` mutates from `""` to an object when the jury result is announced (`SeniService.getSkorSeni:243-249`):
```json
{"juriTeratas":<juri object>,"juriTerendah":<juri object>,"totalNilai":<number>,"nilaiTeratas":<number>,"nilaiTerendah":<number>}
```
while the DB column `pertandingan_seni.skor_akhir` (varchar) receives only `skor_seni.totalNilai` (`SeniService.js:152,167,182`) — i.e. a number stored in a text column, and `tanggal_pertandingan` is stamped with `moment(...).format("YYYY-MM-DD HH:mm:ss")` (`:153,168,183`).

Read path (`SeniService.getPertandinganData:20-35`) re-attaches live `pesilat`, `kategori`, `nomor_pool`, `nomor_penampil`, `tanggal_pertandingan` to the parsed blob, so blob values for those fields are stale/overwritten.

**Live reality**: the three `pertandingan_seni` rows have `data_pertandingan = NULL` (id 4) and `'{}'` (ids 5,6) — the blob is only initialised by `SeniController.mulaiPertandingan:65-70`, and these matches were created by `JadwalSeniController.generateJadwalSeni` but never (re)started after that code path existed. `JSON.parse(null)` returns `null`, so `SeniService.getPertandinganData` would throw on row 4 (`data_pertandingan.pesilat = …` at `:28`); `TandingService.getPertandinganData` has the same failure mode for any `pertandingan` row with NULL blob.

### 6.7 `app/DTO/RespPertandingan.js` and `app/DTO/SeniInterface.js`

Both are shape-only classes with **no references anywhere in `app/`, `resources/`, `start/`, `public/`** (dead DTOs, likely from a removed JSON API):
```js
// app/DTO/RespPertandingan.js:1-14
{id:"", ronde:1, merah:{nama:"",kontingen:""}, biru:{nama:"",kontingen:""}, kelas:"", pemenang:""}
// app/DTO/SeniInterface.js:1-11
{id:null, pool:null, nomor_penampil:null, pesilat:null, kategori_seni:null, dewanJuri:null, is_diskualifikasi:null}
```
Note the different naming (`kategori_seni` vs live `kategori`, `is_diskualifikasi` vs live `diskualifikasi`) — they never matched the stored blobs.

### 6.8 Write paths for the blobs

| Blob | Written by | Mechanism |
|---|---|---|
| `pertandingan.data_pertandingan` | `TandingService.setPertandinganData:65-72` via `inputSkor:74-78`, `hapusSkor:80-90`, `kontrolRonde:92-100`; `TandingController.mulaiPertandingan:39-43`, `pengumumanPemenangBaru:129-131` | `JSON.stringify(whole object)` into the column; socket handlers read the blob, mutate in memory, stringify back — last write wins, no concurrency control |
| `pertandingan_seni.data_pertandingan` | `SeniService.setPertandinganData:37-44` via `inputSkorPengurangan/Kemantapan/Hukuman`, `hapusSkorHukuman`, `setDiskualifikasi`, `setPengumumanSkor*`, `inputSkorGanda`, `inputSkorHukumanGanda`, `hapusHukumanGanda`; `SeniController.mulaiPertandingan:65-70` | idem |

`start/socket.js` is only a dispatcher (`:17-156`); it has no DB code of its own. Two handlers (`input-skor`, `input-skor-pengurangan`, etc.) each do read → service read → mutate → save, so two judges clicking simultaneously can overwrite each other.

---

## 7. Live data inventory

Counts (`SELECT count(*)`) and total = 180 rows across 16 data tables + 25 migration rows.

| Table | Rows | Null timestamps | Notes |
|---|---:|---|---|
| `users` | 0 | – | auth unused |
| `tournament` | 3 | created_at NULL ×2 | ids 5,6,10 survive of 12 allocated; one active |
| `kelas` | 31 | 21 | `id=1` has `tournament_id=NULL`; ids 2,4 missing; tournament 10 skips `D Putri` |
| `kategori_seni` | 14 | 6 | `jenis` filled for all 14 (backfill endpoint) |
| `kontingen` | 41 | 34 | ids 5,6 point at deleted tournament 3 |
| `jabatan` | 5 | 2 | `Manager` vs `Manajer` spelling |
| `pesilat` | 14 | 9 | ids 5,9 have kontingen from tournament 3; id 2 has `tournament_id=NULL` |
| `pesilat_seni` | 6 | 6 | one row per team entry, `anggota_seni` empty |
| `officials` | 5 | 4 | id 1 belongs to deleted tournament 3 |
| `settings` | 2 | 2 | TEMPLATE_BAGAN + TEMPLATE_TANDING |
| `anggota_seni` | 0 | – | dead |
| `undian` | 5 | 0 | 2 tanding + 3 seni; no `is_locked` column |
| `peserta_undian` | 12 | 0 | 4/5/1/1/1 per undian |
| `pertandingan` | 11 | 0 | 1 orphan with `jenis=NULL`; 6 KUALIFIKASI + 4 ELIMINASI + 1 NULL |
| `kualifikasi` | 6 | 0 | ids 7–12 (1–6 deleted); one row with both ids NULL |
| `eliminasi` | 4 | 0 | ids 5–8 (1–4 deleted) |
| `pertandingan_seni` | 3 | 0 | all in tournament 5, pools 1–2 |
| `adonis_schema` | 25 | – | 26 migration files |

Representative rows (verbatim, test data):

**tournament** (all 3):
```
id=5  created_at=NULL            updated_at=2021-06-20 17:02:59  nama='Pra Porda 2021'
      tempat='Jakarta '  waktu='21 - 28 Januari 2021'  is_active=1  jadwal_generated=1
      jumlah_gelanggang=2  jadwal_seni_generated=1  jumlah_pool=2
      logo_1='/uploads/logo_1_Pra_Porda_2021.png'  logo_2='/uploads/logo_2_Pra_Porda_2021.jpeg'
id=6  created_at=NULL            nama='POMNAS 2021'     tempat='Makassar, Sulawesi Selatan'
      waktu='29 Maret - 4 April 2021'  is_active=0  jadwal_generated=0  jadwal_seni_generated=0
id=10 created_at=2021-03-27 14:45:46  nama='Turnamen Pra Proda 2021'  tempat='Makassar, Sulawesi Selatan'
      waktu='27 - 30 Maret 2020'  is_active=0  logo_1='/uploads/p8TukSJY3cAN-original.jpeg'
```

**kelas** (excerpt): `(1,'lls',NULL)`, `(3,'A Putra 1',5)`, `(5,'B Putra',5)` … `(25,'K Putri',5)`, `(26,'A Putra',10)` … `(33,'E Putri',10)`. Tournament 5 has no `A Putra` (id 3 was renamed `A Putra 1`); `created_at/updated_at` are NULL for ids 5–25.

**kategori_seni** (excerpt): `(3,'Ganda Putrak',3,'GANDA')` (typo), `(4,'Tunggal Putra',5,'TUNGGAL')`, `(5,'Ganda Putra',5,'GANDA')`, `(6,'Regu Putra',5,'REGU')`, `(7,'Tunggal Putri',5,'TUNGGAL')`, `(8,'Ganda Putri',5,'GANDA')`, `(9,'Regu Putri',5,'REGU')`, `(10..15, tournament 10)`, `(16,'Tunggal Putri',NULL,'TUNGGAL')` — an orphan created at `2021-06-26 16:19:22` with no tournament.

**kontingen**: tournament 3 → `Sulawesi Selatan`, `Maros`; tournament 5 → the 34 provinces (ids 7–40, `created_at` NULL); tournament 10 → 5 rows (ids 41–45). Duplicate names across tournaments are normal and resolved by `(tournament_id, nama)` lookups.

**jabatan**: `(1,'Manager',3)`, `(2,'Manajer',5)`, `(3,'Pelatih',5)`, `(4,'Manager',10)`, `(5,'Official',10)`.

**pesilat** (all 14; shows orphan/cross-tournament rows):
```
2  Andi Manunggal         kontingen=5   kelas=3   tournament=NULL
3  Andi Manunggal 3       kontingen=6   kelas=5   tournament=3   ← tournament 3 deleted
5  Okky Muharia           kontingen=5   kelas=3   tournament=5   ← kontingen from deleted tournament 3
6  Akbar Riahdita         kontingen=12  kelas=3   tournament=5
7  Sutrisno Zakia         kontingen=7   kelas=3   tournament=5
8  Fikri Syahrul Atiyasari kontingen=15 kelas=3   tournament=5
9  Surya Widian           kontingen=5   kelas=5   tournament=5   ← kontingen from deleted tournament 3
10 Azrul Jaya             kontingen=12  kelas=5   tournament=5
11 Deka Junaidi           kontingen=7   kelas=5   tournament=5
12 Ferhat Gibran          kontingen=15  kelas=5   tournament=5
13 Abdullah Hosea         kontingen=16  kelas=5   tournament=5
14 Andi Alfiansyah        kontingen=41  kelas=27  tournament=10
15 Nurjannah              kontingen=43  kelas=30  tournament=10
17 Andi                   kontingen=7   kelas=3   tournament=5
```
(`ids 1,4,16` absent; `pesilat` sequence is at 17.)

**pesilat_seni** (all 6):
```
2 kategori_seni=4 kontingen=5  tournament=5 nama='Hafizh Anjani'
3 kategori_seni=5 kontingen=12 tournament=5 nama='Farizi Hamada'
4 kategori_seni=6 kontingen=7  tournament=5 nama='Yusuf Wildani'
5 kategori_seni=7 kontingen=5  tournament=5 nama='Dikposa Rahmawati'
6 kategori_seni=8 kontingen=12 tournament=5 nama='Radja Agustiana'
7 kategori_seni=9 kontingen=7  tournament=5 nama='Aldi Kahfi'
```
Note ids 2 and 5 also point at kontingen 5 (tournament 3). For GANDA/REGU there is **one row per team**, so the two/three partner names that should live in `anggota_seni` are absent (the two DKI Jakarta ganda/regu entries are separate `pesilat_seni` rows with `nama` suffixes in the seed).

**officials** (all 5): `(1,'Andi Manunggal',kontingen=6,jabatan=1,tournament=3)`, `(3,'Rizki Villaransi',5,2,5)`, `(4,'Yoedhistiera Herdianti',12,3,5)`, `(5,'Syarief Lomo',5,2,5)`, `(6,'Ismail Riechal Vanesha',12,3,5)` — ids 3/5 reference kontingen 5, which belongs to deleted tournament 3.

**settings** (2 rows, no timestamps):
```
id=1 setting_type='TEMPLATE_BAGAN'    len=3701  brackets 2..19 (keys "2".."19")
id=2 setting_type='TEMPLATE_TANDING'  len=1146  {id:12, ronde:3, merah:pesilat#5, biru:pesilat#8, ...}
```

**undian** (all 5):
```
1 type='tanding' tournament=5 kelas=3    kategori_seni=NULL draw_count=12
2 type='tanding' tournament=5 kelas=5    kategori_seni=NULL draw_count=7
3 type='seni'    tournament=5 kelas=NULL kategori_seni=4    draw_count=1
4 type='seni'    tournament=5 kelas=NULL kategori_seni=7    draw_count=1
5 type='seni'    tournament=5 kelas=NULL kategori_seni=5    draw_count=1
```

**peserta_undian** (12): `(1..4) undian=1 pesilat=7,6,5,8 nomor=3,4,2,1`; `(5..9) undian=2 pesilat=11,12,13,9,10 nomor=3,4,5,2,1`; `(10) undian=3 pesilat_seni=2 nomor=1`; `(11) undian=4 pesilat_seni=5 nomor=1`; `(12) undian=5 pesilat_seni=3 nomor=1`. `undian=1` draw_count is 12 but only 4 rows — re-draws renumbered the same rows (`UndianService.tanding:36-49`).

**pertandingan** (11 rows, DB columns only):
```
id created_at          updated_at          tanggal             sm  sb  pemenang alasan          status         tour kelas ronde jenis        gel  partai  len(blob)
11 2021-03-20 03:58:19 2021-05-28 21:21:47 NULL                NULL NULL NULL    NULL            BELUM_DIMULAI  5    3     1     NULL         NULL NULL    NULL
12 2021-03-20 03:58:45 2021-05-28 21:21:47 2021-03-27 23:32:36 NULL NULL MERAH   'Menang Teknk'  SELESAI        5    3     1     KUALIFIKASI  NULL '1'     6253
13 2021-03-20 03:58:45 2021-06-16 17:31:30 NULL                NULL NULL MERAH   NULL            BELUM_DIMULAI  5    3     1     KUALIFIKASI  1    '2'     1371
14 2021-03-20 03:58:45 2021-06-16 17:31:17 2021-06-13 01:36:24 0    0    MERAH   'Menang Angka'  BELUM_DIMULAI  5    3     2     ELIMINASI    1    '10'    3555
15 2021-03-20 03:58:45 2021-05-28 21:21:47 NULL                NULL NULL MERAH   NULL            BELUM_DIMULAI  5    5     1     KUALIFIKASI  NULL NULL    NULL
16 2021-03-20 03:58:45 2021-05-28 21:21:47 NULL                NULL NULL MERAH   NULL            BERJALAN       5    5     1     KUALIFIKASI  NULL '3'     997
17 2021-03-20 03:58:45 2021-05-28 21:21:47 NULL                NULL NULL MERAH   NULL            BELUM_DIMULAI  5    5     1     KUALIFIKASI  NULL NULL    NULL
18 2021-03-20 03:58:45 2021-06-16 17:31:17 2021-06-08 00:54:30 0    0    MERAH   'Menang Mutlak' BERJALAN       5    5     1     KUALIFIKASI  1    '4'     6253
19 2021-03-20 03:58:45 2021-05-28 21:21:47 NULL                NULL NULL BIRU    NULL            BELUM_DIMULAI  5    5     2     ELIMINASI    NULL NULL    NULL
20 2021-03-20 03:58:45 2021-06-13 03:37:36 NULL                NULL NULL BIRU    NULL            SELESAI        5    5     2     ELIMINASI    NULL NULL    NULL
21 2021-03-20 03:58:45 2021-05-28 21:21:47 NULL                NULL NULL NULL    NULL            BELUM_DIMULAI  5    5     3     ELIMINASI    NULL NULL    NULL
```

**kualifikasi** (all 6) and **eliminasi** (all 4) — note the ids (`*_id`) in `eliminasi` are **pertandingan** ids:
```
kualifikasi: (7, m=5,  b=8,  pertandingan=12)
             (8, m=6,  b=7,  pertandingan=13)
             (9, m=11, b=NULL, pertandingan=15)   ← BYE red
             (10,m=12, b=10, pertandingan=16)
             (11,m=NULL,b=NULL, pertandingan=17)  ← empty match (both null)
             (12,m=13, b=9,  pertandingan=18)
eliminasi:  (5, pertandingan=14, pemenang_a=12, pemenang_b=13)
            (6, pertandingan=19, pemenang_a=15, pemenang_b=16)
            (7, pertandingan=20, pemenang_a=17, pemenang_b=18)
            (8, pertandingan=21, pemenang_a=19, pemenang_b=20)
```

**pertandingan_seni** (all 3): `(4, status=BELUM_DIMULAI, diskualifikasi=0, kategori=4, pesilat_seni=2, peserta_undian=10, nomor_pool=2, nomor_penampil='1', tanggal=NULL, blob=NULL)`, `(5, BERJALAN, 0, kategori=7, pesilat_seni=5, pu=11, pool=1, '1', blob='{}')`, `(6, BELUM_DIMULAI, 0, kategori=5, pesilat_seni=3, pu=12, pool=1, '1', blob='{}')`.

### 7.1 JSON blob quirks in live data

* `pertandingan` blob values are JSON-objects; `json_valid` = 1 for ids 12,13,14,16,18 and NULL for the rest.
* Top-level key sets differ per row: ids 12,13,16,18 → `id,ronde,merah,biru,kelas,pemenang,dewanJuri,nomor_partai`; id 14 additionally has `updated_at` (`"2021-06-13 00:27:36"`, which is **older** than the DB row's `updated_at=2021-06-16 17:31:17` — snapshot drift).
* `pemenang` inside every blob is `"-"` even where the DB row is `MERAH`/`BIRU`.
* Rows 12 and 18 have the same blob length (6 253) and differ **only** in the embedded `id` (12 vs 18) — hand-duplicated test scoring for two different matches, i.e. identical judge inputs.
* `dewanJuri` always has exactly 5 entries keyed `"1"`..`"5"`; a judge that never scored keeps `penilaian: []`.
* `nilaiString` is sometimes a number and sometimes a string (`"1+1"`, `"1+2"`, `"1+3"`), and `nilai` for a combo is the sum (`4`) while `nilaiString` keeps the pair.
* `pertandingan_seni.data_pertandingan` is `NULL` / `'{}'`, never populated (see §6.6).

---

## 8. Seeding, factories, raw SQL, `database/query-update1.sql`

* **`database/factory.js`** is entirely commented out (`:15-20`); no blueprints, no `database/seeds/` directory exists. There is no factory or seeder infrastructure at all.
* **Only seed path** is `GET tournament/seed/:id` (`start/routes.js:36` → `TournamentController.seed`, `:75-140`) described in §6.1. It creates kontingen/kelas/kategori (bulk, transaction) and pesilat/pesilat_seni (per row, **outside** the transaction), then responds `{success: true}` even when partially failed (the catch is broken).
* **`settings` has no writer.** No migration, seeder, controller or service inserts `TEMPLATE_BAGAN`/`TEMPLATE_TANDING`/`query-update1.sql`; the only SQL touching settings is an `UPDATE` in `database/query-update1.sql:1-3`. A clean `migration:run` therefore leaves `settings` empty, and:
  * `PertandinganService.getTemplateBagan` (`:52-63`) does `Setting.findBy(...)` then `JSON.parse(templateBaganSetting.setting_value)` → `TypeError` (null) whenever bracket generation or bracket view runs;
  * `TandingService.getInitDataPertandingan` (`:140-144`) does `initData.setting_value` on `null` → crash on first "mulai pertandingan".
* **Raw SQL / query builder** (no `Database.raw` anywhere):
  * `RekapService` uses `Database.distinct/from/select/where/orderBy/limit` against literal table names (`:34-55,133-145`) — recalculation of finalists and medal tables bypasses models entirely.
  * `JadwalTandingController.getNilai:286` — `Database.select('data_pertandingan').from('pertandingan').where({id}).first()`, then `JSON.parse`.
  * `TournamentService.deleteTournamentData:98-118` — iterates a hard-coded table list with `Database.table(table).where('tournament_id', id).del()`. Table list: `pertandingan, pertandingan_seni, undian, pesilat_seni, pesilat, officials, kontingen, jabatan, kelas, kategori_seni` (`:100-111`). It **omits** `kualifikasi`, `eliminasi`, `peserta_undian`, `anggota_seni`, `settings`; the `_.each` callback is `async` but is not awaited (`:113-117`), so the deletes race and `deleteTournament` may run first when called from `TournamentController.delete:60-61`.
  * `TournamentController.seed:100-105` — `Database.beginTransaction()`, three `createMany(..., trx)`, `trx.commit()`; no rollback path that awaits.
* **`database/query-update1.sql`**: one `UPDATE settings SET setting_value='<22 KB JSON>' WHERE setting_type = "TEMPLATE_BAGAN";` (note the double-quoted string literal, which SQLite accepts as a fallback). It is **not applied** to the live file: the live `TEMPLATE_BAGAN` has only brackets `2..19` (18 keys, 3 701 B) but for those keys it is **identical** to the SQL file (verified key-by-key); the SQL would extend to `2..50` (49 keys). The extended portion contains malformed brackets that would poison bracket generation:
  * `31`, `32`: duplicated participants `6,8,10,12,14` (e.g. `["Undian:6","Undian:8"]` where 7/9/11/13 were intended);
  * `43`, `44`: `"Undian:6"` reused;
  * `46`: `["Undian:444","Undian:45"]` — out of range;
  * `48`: `"Undian:34"` and `"Undian:38"` reused.
  `PertandinganService.mapMatchups:239-258` resolves `"Undian:<n>"` through `undian.peserta`; an unresolvable number yields `undefined`, which later becomes `parseInt(undefined)=NaN` in `createMatchups:278-279` and silently produces a BYE.
* `templates/init_data_pertandingan.json` (1 661 B) is the pretty-printed source of live `TEMPLATE_TANDING` (only whitespace differs) but is referenced by **no code** — a useful seed artefact for the rewrite.

---

## 9. Integrity hazards for a clean-slate reimplementation

1. **FKs never enforced.** No `PRAGMA foreign_keys=ON` in the repo; the file itself has it off. Consequences already visible: 6 dangling `tournament_id=3` rows, `kelas.tournament_id=NULL`, `pesilat.tournament_id=NULL` (id 2), `pesilat_seni` rows whose `kontingen` belongs to a deleted tournament.
2. **Cascade expectations are wrong.** Only `tournament_id` on kelas/kategori_seni/kontingen/jabatan/pesilat/pesilat_seni/officials cascades. `pesilat.kontingen_id/kelas_id`, ALL of `kualifikasi`, `eliminasi`, `pertandingan`, `pertandingan_seni`, `undian`, `peserta_undian`, `anggota_seni` are `NO ACTION`. So `DELETE FROM tournament` with FKs enabled would fail as soon as `undian`/`pertandingan` rows exist, and delete-tournament leaves bracket/undian children behind (the service's own table list also misses them).
3. **Orphan/half-orphan rows in live data** (all verified by SQL): `kelas#1 (tournament NULL)`, `kategori_seni#16 (tournament NULL)`, `pesilat#2 (tournament NULL, kelas from tournament 5, kontingen from deleted 3)`, `pesilat#3/#5/#9` cross-tournament links, `officials#1/#3/#5`, `kontingen#5/#6`, `jabatan#1`, `kategori_seni#3`. `pertandingan#11` has no `kualifikasi`/`eliminasi` child and `jenis=NULL`.
4. **`pertandingan#11` is an artefact of non-atomic generation.** `createMatchups` saves the `pertandingan` first and the `kualifikasi`/`eliminasi` second (`PertandinganService.js:266-303`); row 11 was created at `03:58:19`, all others at `03:58:45`, and sequence values prove ids 1–10 and `kualifikasi` 1–6, `eliminasi` 1–4 were deleted afterwards without their children (or the run was aborted). Any regeneration must be transactional.
5. **Duplicate JSON payloads** (`pertandingan#12` vs `#18`, identical except embedded `id`) and **stale snapshots** (row 14's embedded `updated_at` older than the row). Do not assume blobs are unique per match or internally consistent.
6. **Boolean-as-integer.** `is_active`, `jadwal_generated`, `jadwal_seni_generated`, `diskualifikasi` are declared `boolean` and stored `0`/`1` (`typeof` = integer). `TournamentHelper.js:15` queries `is_active = 1`; a `STRICT`/`CHECK (x IN (0,1))` rebuild is safe but a JS-boolean binding must be normalised to 0/1.
7. **No single-active-tournament constraint.** `activateTournament` (`TournamentService.js:36-41`) does two statements without a transaction; `TournamentHelper` uses `findBy` (first row). Parallel requests can leave two active rows or none.
8. **Type mismatches in "numeric text" columns.** `pertandingan.nomor_partai` and `pertandingan_seni.nomor_penampil` are `varchar(255)` but always hold integers as text; `nomor_gelanggang`, `nomor_pool`, `ronde`, `draw_count`, `nomor_undian` are real `INTEGER`. Sorting/printing code sorts `nomor_partai` lexicographically (`JadwalTandingController.js:221,266` `_.sortBy`) → `"10"` sorts before `"2"`. `pertandingan_seni.skor_akhir` is `varchar` receiving `skor_seni.totalNilai` (number) at `SeniService.js:152,167,182`.
9. **Date/time format is a loose contract.** Every timestamp is the 19-char text `YYYY-MM-DD HH:mm:ss` (local time, no zone, no ms), verified across `created_at`, `updated_at`, `tanggal_pertandingan` (`bad_len = 0`, nulls only). `tournament.waktu` is free text (`'21 - 28 Januari 2021'`), not a date. `tanggal_pertandingan` is set exactly once, at announcement, from `moment(new Date()).format(...)` (`TandingController.js:86,109`; `SeniService.js:153,168,183`), so it is server-local time. The seni admin screen prints it verbatim (`public/pertandingan/assets/js/modul/{tunggal,ganda,regu}-admin.js` — `.js-current-date`), so switching to ISO-8601-with-`T` would be user-visible.
10. **Status/alasan are unconstrained free text.** `pengumumanPemenang` stores `params.alasan` as typed (`TandingController.js:85`, variable `alasanKemenangan` at `:83` is computed then unused); `pengumumanPemenangBaru` lowercases (`:106,108`) and compares to `'menang angka'` (`:111`). DB values include a typo (`'Menang Teknk'`) and code writes `'Menang BYE'` in generation (`PertandinganService.js:283,288`) which never appears live. `status` has `BERJALAN` while the enum says `SEMENTARA_BERJALAN`.
11. **Generation guards are one-way.** `tournament.jadwal_generated` / `jadwal_seni_generated` block regeneration (`JadwalTandingController.js:24`, `JadwalSeniController.js:21`); there is no route to unset them, while `resetGelanggang` (`:131-140`) and `resetPool` (`:123-131`) only null out positions. Re-drawing (`UndianService.tanding:47`) renumbers `peserta_undian` without touching `pertandingan*`, so old `kualifikasi`/`peserta_undian` links drift.
12. **No unique constraints anywhere except `users`.** Duplicates possible for `(tournament_id,nama)` in kelas/kontingen/kategori/jabatan, `peserta_undian(undian_id,nomor_undian)`, `kualifikasi(pertandingan_id)`, `pertandingan_seni(tournament_id,kategori_id,pesilat_seni_id)`, `settings(setting_type)`. The code depends on "first row wins" (`findBy`, `.first()`, `findOrCreate`).
13. **Re-draw / seed races.** `UndianService.tanding/seni` do `findOrCreate` then per-row lookups inside loops with no transaction; `TournamentController.seed` awaits a `_.each` of async callbacks.
14. **JSON blobs are unvalidated and nullable, but readers assume objects.** `TandingService.getPertandinganData:47` and `SeniService.getPertandinganData:24` call `JSON.parse` and immediately dereference; `NULL` (pertandingan 11/15/17/19/20/21; pertandingan_seni 4) and `'{}'` (pertandingan_seni 5,6) both crash or produce incomplete objects. `SeniService.getTotalNilaiJurus` indexes `jurus[0].jumlahNilai` (`:265`) → throws if `daftarNilai` is empty or `nomorJurus` unmatched.
15. **`getPertandinganStatus` returns `undefined` for unknown status** (`PertandinganService.js:204-221`), then `.status.name` is read in several places.
16. **`getPertandinganSeniList` returns the wrong variable** (`PertandinganService.js:91-117`: builds `responseList` with enriched objects but `return pertandinganList` — raw rows). Callers (`JadwalSeniController.cetakJadwal:149-158`) then use `p.kategori.nama` on an object whose `kategori_id` is a number → `p.kategori` undefined → throw. This is a live code bug, not just data.
17. **Recap hard-codes assumptions.** `RekapService.getRekapJuara:34-43` assumes ≥2 distinct `ronde` values (else `rondeSemiFinal` undefined but catch returns `{}`), and `getRekapMedali:159-199` writes `rekapList[kontingen_id]` without existence check — for tournament 5, pesilat#5/#9 have `kontingen_id=5` which is **not** in tournament 5's kontingen list (it belongs to deleted tournament 3), so the medal recap throws `TypeError: Cannot read properties of undefined (reading 'medali')` when a medal is computed for them. This is a direct consequence of the dangling FKs.
18. **`users`/auth is vestigial.** `users` empty, `APP_KEY` empty (`.env:8`), no login route (commented `start/routes.js:20`), `User.tokens` targets a missing model, no `tokens` table. Do not carry `users`/auth into a first rewrite milestone unless login is in scope.
19. **Bracket template overflow.** `getTemplateBagan(n)` returns `undefined` for `n > 19` against the live settings (and `n > 50` against `query-update1.sql`) → `bagan.jumlah` throws (`PertandinganService.js:57-62`). Live `draw_count` is 12/7, so the bug is latent.
20. **Hard deletes left id holes and higher AUTOINCREMENT watermarks.** `sqlite_sequence` vs `max(id)`: tournament 12/10, kategori_seni 17/16, kontingen 45/45 with ids 5–45, officials 6/6, kelas 33/33, pesilat 17/17, pertandingan 21/21, kualifikasi 12/12, eliminasi 8/8. Live ids therefore skip: tournament 1–4 and 7–9 and 11–12, kelas 2 and 4, kontingen 1–4, kategori_seni 1–2, officials 2, pesilat 1/4/16, pesilat_seni 1, pertandingan 1–10, kualifikasi 1–6, eliminasi 1–4. Any JSON snapshot, exported bagan or bookmarked URL that captured an id still points at a deleted row (see `settings.TEMPLATE_TANDING` embedding pesilat 5/8 and kelas 3, and `pertandingan#12`'s blob embedding kontingen 5 whose tournament was deleted). Import the live ids verbatim; do not renumber.

---

## 10. Recommendations for the new SQLite schema (Bun + typed SQLite)

### 10.1 Principles

1. **Keep observable payloads byte-compatible where the UI parses them.** The two `data_pertandingan` JSON documents are read directly by Edge-rendered admin screens and socket clients; normalising them is fine only if the new backend still *serves* the same JSON shape (or a versioned superset).
2. **Preserve ids.** Keep AUTOINCREMENT integer ids and, when importing the committed data, import the exact ids (gaps included) — several stored JSON snapshots and exported artifacts reference them, and `settings.TEMPLATE_TANDING` embeds pesilat 5/8 + kelas 3.
3. **Enforce integrity in the new DB** (`PRAGMA foreign_keys=ON` + real FKs + CHECKs) but **clean the seeded data first**: delete/neutralise the 6 `tournament_id=3` rows, `kelas#1`, `kategori_seni#16`, `pesilat#2`, and `pertandingan#11`, or the import will fail.
4. **Use `STRICT` tables** (SQLite ≥ 3.37, Bun ships 3.4x) so declared types are enforced; use `INTEGER` for booleans (`CHECK (x IN (0,1))`), `TEXT` for datetimes with a `CHECK (x GLOB '____-__-__ __:__:__')` when you keep the legacy format.
5. **Reuse the JSON only as a render cache**, not as the source of truth: normalise scores into rows, then build the legacy JSON on read.

### 10.2 DDL sketch (SQLite dialect)

```sql
PRAGMA foreign_keys = ON;  PRAGMA journal_mode = WAL;

CREATE TABLE tournament (
  id INTEGER PRIMARY KEY AUTOINCREMENT, nama TEXT NOT NULL, tempat TEXT, waktu TEXT,
  is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0,1)), logo_1 TEXT, logo_2 TEXT,
  jadwal_generated INTEGER NOT NULL DEFAULT 0 CHECK (jadwal_generated IN (0,1)),
  jadwal_seni_generated INTEGER NOT NULL DEFAULT 0 CHECK (jadwal_seni_generated IN (0,1)),
  jumlah_gelanggang INTEGER, jumlah_pool INTEGER, created_at TEXT, updated_at TEXT);
CREATE UNIQUE INDEX ux_tournament_active ON tournament(is_active) WHERE is_active = 1;

CREATE TABLE kelas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournament(id) ON DELETE CASCADE ON UPDATE CASCADE,
  nama TEXT NOT NULL, created_at TEXT, updated_at TEXT, UNIQUE (tournament_id, nama));
CREATE TABLE kategori_seni (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournament(id) ON DELETE CASCADE ON UPDATE CASCADE,
  nama TEXT NOT NULL, jenis TEXT NOT NULL CHECK (jenis IN ('TUNGGAL','GANDA','REGU')),
  created_at TEXT, updated_at TEXT, UNIQUE (tournament_id, nama));
CREATE TABLE kontingen (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournament(id) ON DELETE CASCADE ON UPDATE CASCADE,
  nama TEXT NOT NULL, created_at TEXT, updated_at TEXT, UNIQUE (tournament_id, nama));
CREATE TABLE jabatan (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournament(id) ON DELETE CASCADE ON UPDATE CASCADE,
  nama TEXT NOT NULL, created_at TEXT, updated_at TEXT, UNIQUE (tournament_id, nama));
CREATE TABLE pesilat (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournament(id) ON DELETE CASCADE,
  kelas_id INTEGER NOT NULL REFERENCES kelas(id) ON DELETE CASCADE,
  kontingen_id INTEGER NOT NULL REFERENCES kontingen(id) ON DELETE CASCADE,
  nama TEXT NOT NULL, created_at TEXT, updated_at TEXT);
CREATE TABLE pesilat_seni (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournament(id) ON DELETE CASCADE,
  kategori_seni_id INTEGER NOT NULL REFERENCES kategori_seni(id) ON DELETE CASCADE,
  kontingen_id INTEGER NOT NULL REFERENCES kontingen(id) ON DELETE CASCADE,
  nama TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE anggota_seni (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pesilat_seni_id INTEGER NOT NULL REFERENCES pesilat_seni(id) ON DELETE CASCADE,
  nama TEXT NOT NULL, urutan INTEGER NOT NULL DEFAULT 1, UNIQUE (pesilat_seni_id, urutan));
CREATE TABLE official (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournament(id) ON DELETE CASCADE,
  kontingen_id INTEGER REFERENCES kontingen(id) ON DELETE CASCADE,
  jabatan_id INTEGER REFERENCES jabatan(id) ON DELETE CASCADE,
  nama TEXT NOT NULL, created_at TEXT, updated_at TEXT);
CREATE TABLE undian (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournament(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('tanding','seni')),
  kelas_id INTEGER REFERENCES kelas(id) ON DELETE CASCADE,
  kategori_seni_id INTEGER REFERENCES kategori_seni(id) ON DELETE CASCADE,
  draw_count INTEGER NOT NULL DEFAULT 0,
  is_locked INTEGER NOT NULL DEFAULT 0 CHECK (is_locked IN (0,1)),
  created_at TEXT, updated_at TEXT,
  CHECK ((type='tanding' AND kelas_id IS NOT NULL AND kategori_seni_id IS NULL)
      OR (type='seni'    AND kategori_seni_id IS NOT NULL AND kelas_id IS NULL)));
CREATE UNIQUE INDEX ux_undian_tanding ON undian(tournament_id, kelas_id)        WHERE type='tanding';
CREATE UNIQUE INDEX ux_undian_seni    ON undian(tournament_id, kategori_seni_id) WHERE type='seni';

CREATE TABLE peserta_undian (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  undian_id INTEGER NOT NULL REFERENCES undian(id) ON DELETE CASCADE,
  pesilat_id INTEGER REFERENCES pesilat(id) ON DELETE CASCADE,
  pesilat_seni_id INTEGER REFERENCES pesilat_seni(id) ON DELETE CASCADE,
  nomor_undian INTEGER NOT NULL, created_at TEXT, updated_at TEXT,
  UNIQUE (undian_id, nomor_undian),
  CHECK ((pesilat_id IS NULL) <> (pesilat_seni_id IS NULL)));

CREATE TABLE pertandingan (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournament(id) ON DELETE CASCADE,
  kelas_id INTEGER NOT NULL REFERENCES kelas(id) ON DELETE CASCADE,
  jenis TEXT NOT NULL CHECK (jenis IN ('KUALIFIKASI','ELIMINASI')),
  ronde INTEGER NOT NULL CHECK (ronde BETWEEN 1 AND 3),
  status TEXT NOT NULL DEFAULT 'BELUM_DIMULAI' CHECK (status IN ('BELUM_DIMULAI','BERJALAN','SELESAI')),
  pemenang TEXT CHECK (pemenang IN ('MERAH','BIRU','-') OR pemenang IS NULL),
  alasan_kemenangan TEXT, skor_merah INTEGER, skor_biru INTEGER, tanggal_pertandingan TEXT,
  nomor_gelanggang INTEGER,
  nomor_partai TEXT,            -- TEXT: printed/sorted verbatim as text today
  data_pertandingan TEXT,       -- legacy render cache; keep and regenerate from rows
  created_at TEXT, updated_at TEXT);
CREATE UNIQUE INDEX ux_pertandingan_slot ON pertandingan(tournament_id, kelas_id, ronde, nomor_partai);

CREATE TABLE kualifikasi (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pertandingan_id INTEGER NOT NULL UNIQUE REFERENCES pertandingan(id) ON DELETE CASCADE,
  merah_id INTEGER REFERENCES pesilat(id) ON DELETE CASCADE,   -- NULL = BYE
  biru_id  INTEGER REFERENCES pesilat(id) ON DELETE CASCADE,
  created_at TEXT, updated_at TEXT);
CREATE TABLE eliminasi (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pertandingan_id INTEGER NOT NULL UNIQUE REFERENCES pertandingan(id) ON DELETE CASCADE,
  pemenang_a_id INTEGER NOT NULL REFERENCES pertandingan(id) ON DELETE CASCADE, -- child match ids (legacy naming)
  pemenang_b_id INTEGER NOT NULL REFERENCES pertandingan(id) ON DELETE CASCADE,
  created_at TEXT, updated_at TEXT);

CREATE TABLE pertandingan_seni (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournament(id) ON DELETE CASCADE,
  kategori_id INTEGER NOT NULL REFERENCES kategori_seni(id) ON DELETE CASCADE,
  pesilat_seni_id INTEGER NOT NULL REFERENCES pesilat_seni(id) ON DELETE CASCADE,
  peserta_undian_id INTEGER REFERENCES peserta_undian(id) ON DELETE SET NULL,
  nomor_pool INTEGER, nomor_penampil TEXT,
  status TEXT NOT NULL DEFAULT 'BELUM_DIMULAI' CHECK (status IN ('BELUM_DIMULAI','BERJALAN','SELESAI')),
  diskualifikasi INTEGER NOT NULL DEFAULT 0 CHECK (diskualifikasi IN (0,1)),
  skor_akhir TEXT,              -- TEXT on purpose: today a number is serialised into a varchar
  tanggal_pertandingan TEXT, data_pertandingan TEXT, created_at TEXT, updated_at TEXT,
  UNIQUE (tournament_id, kategori_id, pesilat_seni_id));

CREATE TABLE setting (
  setting_type TEXT PRIMARY KEY, setting_value TEXT NOT NULL,
  created_at TEXT, updated_at TEXT);
```

Optional score normalisation (recommended, but see flags below): `pertandingan_juri(pertandingan_id, nomor_juri, nama)` and `pertandingan_nilai(id, pertandingan_id, nomor_juri, sudut, ronde, indikator, nilai, nilai_string)`; `seni_nilai(...)` mirroring `{nomorJurus, jumlahNilai|nilai, kategori}`. Keep a generated/legacy JSON view so the current Edge/socket clients still receive the same document.

### 10.3 Index list (all missing today)

`kelas(tournament_id)`, `kategori_seni(tournament_id)`, `kontingen(tournament_id)`, `jabatan(tournament_id)`, `pesilat(tournament_id, kelas_id)`, `pesilat(kontingen_id)`, `pesilat_seni(tournament_id, kategori_seni_id)`, `pesilat_seni(kontingen_id)`, `official(tournament_id)`, `undian(tournament_id)`, `peserta_undian(undian_id)`, `pertandingan(tournament_id, kelas_id, ronde)`, `pertandingan(tournament_id, nomor_gelanggang)`, `pertandingan_seni(tournament_id, kategori_id, nomor_pool)`, plus the partial uniques above. The legacy app's hot reads are: `Pertandingan.query().where({tournament_id, kelas_id, nomor_gelanggang})`, `PertandinganSeni.query().where({tournament_id, kategori_id, nomor_pool})`, `Kualifikasi/Eliminasi.where({pertandingan_id})`, `PesertaUndian.where({undian_id})`, `Kontingen/Kelas/KategoriSeni/Jabatan.where({tournament_id, nama})`.

### 10.4 Data migration / seeding notes

* Seed the two `settings` rows from `app/DTO` and `templates/init_data_pertandingan.json` (or `query-update1.sql` after fixing its malformed brackets 31,32,43,44,46,48). Decide the maximum supported participant count explicitly; today it's silently 19 (DB) / 50 (SQL).
* Import fixtures: `pesilat_seni` team rows → keep as the entry row and create `anggota_seni` rows from the legacy `"nama 2"`/`"nama 3"` naming if partner names must survive; otherwise document that `anggota_seni` stays empty.
* Clean before import: `tournament_id=3` references (kontingen 5/6, jabatan 1, kategori_seni 3, officials 1, pesilat 2/3/5/9), `kelas#1`, `kategori_seni#16`, `pesilat#2` (NULL tournament), `pertandingan#11` (no children, `jenis=NULL`).
* Normalise `tournament.is_active` to exactly one row before adding the partial unique index (live has one, `id=5`).

### 10.5 Behaviour-change flags (each of these would change observable output)

| Change | What the user sees / breaks | Mitigation |
|---|---|---|
| Recompute `pertandingan.data_pertandingan` from normalised tables instead of trusting the blob | The blob currently carries stale/inconsistent data (`pemenang:"-"` vs DB `MERAH`, row 14's old `updated_at`, identical blobs for 12/18). Regenerating changes displayed JSON and `JadwalTandingController.getNilai` tie-break output (`juri_seri`). | Version the payload (`schema_version`), keep field names, and accept that stale snapshots are "corrected". |
| Fix `getPertandinganSeniList` to return the enriched list (`PertandinganService.js:116`) | Seni schedule printing (`cetakJadwal`, `lihatJadwal`, `seni/jadwal.edge`) currently throws on `p.kategori.nama`; fixing changes a 500 into a document. | Intentional fix; note it as a bugfix in release notes. |
| Add FKs with `ON DELETE CASCADE` to kualifikasi/eliminasi/peserta_undian | Today deleting a tournament/pertandingan silently leaves children (FKs off) and a later regeneration collides with them; with cascade, stale children disappear (and `kualifikasi#11` with both nulls is deletable). | Desired, but audit any workflow that relied on leftovers (there is none in code). |
| Enforce `status IN ('BELUM_DIMULAI','BERJALAN','SELESAI')` | The enum file's `SEMENTARA_BERJALAN` would be rejected; nothing currently writes it. | Drop that enum value or migrate it. |
| Enforce `jenis IN ('KUALIFIKASI','ELIMINASI')` | `pertandingan#11` (`jenis=NULL`) must be deleted/backfilled. | Clean seed data first. |
| Normalise `nomor_partai`/`nomor_penampil` to INTEGER | Printed schedules currently sort these as **text** (`"1","10","2"`), so ordering in `cetakSemuaJadwal`/`cetakJadwal` (`JadwalTandingController.js:219-222,264-267`) and `cetakSemuaJadwal` seni (`JadwalSeniController.js:192-194`) changes. | Keep TEXT + an explicit numeric sort key, or accept a visible ordering fix. |
| Change datetime format to ISO-8601 `T…Z` | Seni admin screens print `data.tanggal_pertandingan` verbatim (`public/pertandingan/assets/js/modul/*-admin.js`), and Edge/bagan templates/exported `.docx`/`.xlsx` embed these strings. | Keep `YYYY-MM-DD HH:mm:ss` local-time TEXT for compatibility; store a parallel UTC column if needed. |
| Make `nilaiString` always a string (or always a number) | Live rows mix `3` and `"1+2"`; the juri display prints it directly (`public/pertandingan/common/model.js:7-16` and view cells). | Preserve the union typed as `TEXT`/`JSON` in the display model. |
| Normalise `dewanJuri` keys `"1"`..`"5"` to integers/rows | Server code indexes `dewanJuri[i.toString()]` (`SeniService.js:198,203`, `TandingService.js:112`) and clients index `data.dewanJuri[nomorJuri]`; a numeric-key JSON object still serialises the same, but a row-based API requires client changes. | Keep the object keyed by stringified juri number in the served JSON. |
| Drop `settings` key/value for real tables | `UndianController` and `PertandinganService` read `setting_value` as a JSON **string**; the view passes it raw to JS. | Keep text-typed columns or wrap. |
| Add unique `(tournament_id,nama)` to kelas/kontingen/kategori | A duplicate would now fail instead of silently creating a second row that `findBy` never uses (risk of hidden rows). | Dedupe on import; surface errors in UI. |
| `UNIQUE(pertandingan_id)` on kualifikasi/eliminasi | Duplicate children (possible today because generation is non-transactional) would fail loudly. | Desired. |
| Enforce `peserta_undian` exactly-one-of(pesilat,pesilat_seni) | Live data already satisfies it (verified: no row has both/neither). | Safe. |
| Removing `users`/auth tables | No behaviour change today (0 rows, routes commented) — but if the rewrite plans login, keep the table. | Decide scope. |
| Renaming `kategori_id` → `kategori_seni_id`, `pemenang_a_id` → `child_a_pertandingan_id` | Cleaner, but any SQL/JSON consumer using old names breaks (`pertandingan_seni.data_pertandingan.kategori`, `JadwalSeniController` uses `p.kategori`). | Add compatibility views or map in code. |

---

## 11. Verification appendix (reproducible)

```bash
SQLITE=/home/agent/sdk/android/platform-tools/sqlite3
$SQLITE database/digisilat.sqlite '.tables' ; $SQLITE database/digisilat.sqlite '.schema'
$SQLITE database/digisilat.sqlite 'pragma foreign_keys; pragma integrity_check; pragma foreign_key_check;'
for t in users tournament kelas kategori_seni kontingen jabatan pesilat pesilat_seni officials settings \
         anggota_seni undian peserta_undian pertandingan kualifikasi eliminasi pertandingan_seni; do
  $SQLITE -header -column database/digisilat.sqlite "pragma table_info('$t');"
  $SQLITE -header -column database/digisilat.sqlite "pragma foreign_key_list('$t');"
done
$SQLITE database/digisilat.sqlite 'select * from adonis_schema order by id;'
$SQLITE database/digisilat.sqlite "select id,json_valid(data_pertandingan),length(data_pertandingan) from pertandingan;"
$SQLITE database/digisilat.sqlite "select key from json_each(json_extract((select setting_value from settings where setting_type='TEMPLATE_BAGAN'),'$.brackets'));"
$SQLITE database/digisilat.sqlite "select distinct jenis,status,pemenang,alasan_kemenangan from pertandingan;"
```

Cross-checks: live `TEMPLATE_BAGAN` keys 2–19 vs `database/query-update1.sql` keys 2–50 (identical for 2–19, 6 malformed brackets in the extension); `diff app/DTO/pertandingan_seni.json app/DTO/pertandingan_regu.json` (identical); live `TEMPLATE_TANDING` vs `templates/init_data_pertandingan.json` (whitespace only); JSON diff of `pertandingan#12` vs `#18` (only `id` differs); `grep` for `NoTimestamp`, `Database.raw`, `pragma foreign_keys`, `.with(`, `.load(` (all empty/no-op).
