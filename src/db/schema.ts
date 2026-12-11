/**
 * DigiSilat data model — CLEANED rewrite schema (audit 02 §10.2).
 *
 * Design rules that the rest of the app can rely on:
 *
 *  - **Real FKs** (`PRAGMA foreign_keys = ON` is set by `src/db/client.ts`), every
 *    one with an explicit ON DELETE action. Tournament-owned rows cascade, so the
 *    legacy "delete tournament leaves brackets behind" hazard is impossible.
 *  - **STRICT tables.** The generated migration SQL is post-processed to append
 *    `STRICT` to every `CREATE TABLE` (drizzle-kit 0.31 / drizzle-orm 0.45 have no
 *    STRICT option). SQLite is then forced to enforce the declared affinity.
 *  - **Enums are CHECKed.** status / jenis / pemenang / alasan_kemenangan /
 *    undian.type / seni jenis / score buckets are closed sets.
 *  - **Booleans are INTEGER 0/1** (`CHECK (x IN (0,1))`), exactly like the legacy
 *    sqlite file, so JS bindings cannot smuggle `true`/`false` into a query.
 *  - **Datetimes stay TEXT `YYYY-MM-DD HH:mm:ss`** in Asia/Jakarta — the seni
 *    admin screen prints `tanggal_pertandingan` verbatim and exported DOCX/XLSX
 *    embed the same strings (audit 02 §10.5).
 *  - **Legacy ids are preserved verbatim** (`id INTEGER PRIMARY KEY AUTOINCREMENT`
 *    + importer inserts explicit ids), gaps included.
 *  - Scores that used to live in `pertandingan.data_pertandingan` are normalised
 *    into `tanding_penilaian` / `seni_penilaian`. The legacy JSON is rebuilt on
 *    read by `src/domain/payloads/{tanding,seni}.ts`; the old JSON column is kept
 *    as an inert forensic cache (never served).
 *  - `legacy_ref` stores references that pointed at hard-deleted legacy rows and
 *    that the frozen JSON payloads still embed (seed `kontingen#5` still reports
 *    `tournament_id: 3`, a tournament deleted from the seed years ago). It keeps
 *    the FK graph valid while the payload composer can reproduce the legacy
 *    value verbatim.
 */
import { sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

/* ------------------------------------------------------------------------- */
/* Shared fragments                                                           */
/* ------------------------------------------------------------------------- */

/**
 * Legacy datetime wire format: `YYYY-MM-DD HH:mm:ss` (local time, no zone).
 * SQLite GLOB wildcards are `?` (one char) and `*` — NOT LIKE's `_`/`%`.
 */
const TS_FORMAT = "'????-??-?? ??:??:??'"

function tsCheck(name: string, column: unknown) {
  // `column` is a Drizzle column; the cast keeps the helper generic.
  return check(name, sql`${column} IS NULL OR ${column} GLOB ${sql.raw(TS_FORMAT)}`)
}

function boolCheck(name: string, column: unknown) {
  return check(name, sql`${column} IN (0, 1)`)
}

/** Closed-set CHECK for a TEXT enum column (drizzle's `enum` is typing only). */
function enumCheck(name: string, column: unknown, values: readonly string[]) {
  const list = values.map((v) => `'${v.replaceAll("'", "''")}'`).join(', ')
  return check(name, sql`${column} IN (${sql.raw(list)})`)
}

/* ------------------------------------------------------------------------- */
/* Master / tournament-owned tables                                           */
/* ------------------------------------------------------------------------- */

export const tournament = sqliteTable(
  'tournament',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    created_at: text('created_at'),
    updated_at: text('updated_at'),
    nama: text('nama').notNull(),
    tempat: text('tempat'),
    waktu: text('waktu'),
    is_active: integer('is_active').notNull().default(0),
    logo_1: text('logo_1'),
    logo_2: text('logo_2'),
    jadwal_generated: integer('jadwal_generated').notNull().default(0),
    jumlah_gelanggang: integer('jumlah_gelanggang'),
    jadwal_seni_generated: integer('jadwal_seni_generated').notNull().default(0),
    jumlah_pool: integer('jumlah_pool'),
  },
  (t) => [
    // "at most one active tournament" — legacy TournamentHelper assumed it.
    uniqueIndex('ux_tournament_active').on(t.is_active).where(sql`${t.is_active} = 1`),
    boolCheck('ck_tournament_is_active', t.is_active),
    boolCheck('ck_tournament_jadwal_generated', t.jadwal_generated),
    boolCheck('ck_tournament_jadwal_seni_generated', t.jadwal_seni_generated),
    tsCheck('ck_tournament_created_at', t.created_at),
    tsCheck('ck_tournament_updated_at', t.updated_at),
  ],
)

export const kelas = sqliteTable(
  'kelas',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    created_at: text('created_at'),
    updated_at: text('updated_at'),
    nama: text('nama').notNull(),
    tournament_id: integer('tournament_id')
      .notNull()
      .references(() => tournament.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
  },
  (t) => [
    uniqueIndex('ux_kelas_tournament_nama').on(t.tournament_id, t.nama),
    index('ix_kelas_tournament').on(t.tournament_id),
    tsCheck('ck_kelas_created_at', t.created_at),
    tsCheck('ck_kelas_updated_at', t.updated_at),
  ],
)

export const kategoriSeni = sqliteTable(
  'kategori_seni',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    created_at: text('created_at'),
    updated_at: text('updated_at'),
    nama: text('nama').notNull(),
    tournament_id: integer('tournament_id')
      .notNull()
      .references(() => tournament.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    jenis: text('jenis', { enum: ['TUNGGAL', 'GANDA', 'REGU'] }).notNull(),
  },
  (t) => [
    uniqueIndex('ux_kategori_seni_tournament_nama').on(t.tournament_id, t.nama),
    index('ix_kategori_seni_tournament').on(t.tournament_id),
    enumCheck('ck_kategori_seni_jenis', t.jenis, ['TUNGGAL', 'GANDA', 'REGU']),
    tsCheck('ck_kategori_seni_created_at', t.created_at),
    tsCheck('ck_kategori_seni_updated_at', t.updated_at),
  ],
)

export const kontingen = sqliteTable(
  'kontingen',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    created_at: text('created_at'),
    updated_at: text('updated_at'),
    nama: text('nama').notNull(),
    /**
     * Nullable on purpose: the seeded DB holds `kontingen#5/#6` whose
     * `tournament_id` (3) was hard-deleted. `#6` is dropped by the importer,
     * `#5` is important enough (it is embedded in captured payloads) that it is
     * neutralised to NULL and its legacy id recorded in `legacy_ref`.
     */
    tournament_id: integer('tournament_id').references(() => tournament.id, {
      onDelete: 'cascade',
      onUpdate: 'cascade',
    }),
  },
  (t) => [
    uniqueIndex('ux_kontingen_tournament_nama').on(t.tournament_id, t.nama),
    index('ix_kontingen_tournament').on(t.tournament_id),
    tsCheck('ck_kontingen_created_at', t.created_at),
    tsCheck('ck_kontingen_updated_at', t.updated_at),
  ],
)

export const jabatan = sqliteTable(
  'jabatan',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    created_at: text('created_at'),
    updated_at: text('updated_at'),
    nama: text('nama').notNull(),
    tournament_id: integer('tournament_id').references(() => tournament.id, {
      onDelete: 'cascade',
      onUpdate: 'cascade',
    }),
  },
  (t) => [
    uniqueIndex('ux_jabatan_tournament_nama').on(t.tournament_id, t.nama),
    index('ix_jabatan_tournament').on(t.tournament_id),
    tsCheck('ck_jabatan_created_at', t.created_at),
    tsCheck('ck_jabatan_updated_at', t.updated_at),
  ],
)

export const pesilat = sqliteTable(
  'pesilat',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    created_at: text('created_at'),
    updated_at: text('updated_at'),
    nama: text('nama').notNull(),
    kontingen_id: integer('kontingen_id')
      .notNull()
      .references(() => kontingen.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    kelas_id: integer('kelas_id')
      .notNull()
      .references(() => kelas.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    tournament_id: integer('tournament_id')
      .notNull()
      .references(() => tournament.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
  },
  (t) => [
    index('ix_pesilat_tournament_kelas').on(t.tournament_id, t.kelas_id),
    index('ix_pesilat_kontingen').on(t.kontingen_id),
    tsCheck('ck_pesilat_created_at', t.created_at),
    tsCheck('ck_pesilat_updated_at', t.updated_at),
  ],
)

export const pesilatSeni = sqliteTable(
  'pesilat_seni',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    created_at: text('created_at'),
    updated_at: text('updated_at'),
    kategori_seni_id: integer('kategori_seni_id')
      .notNull()
      .references(() => kategoriSeni.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    kontingen_id: integer('kontingen_id')
      .notNull()
      .references(() => kontingen.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    tournament_id: integer('tournament_id')
      .notNull()
      .references(() => tournament.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    nama: text('nama'),
  },
  (t) => [
    index('ix_pesilat_seni_tournament_kategori').on(t.tournament_id, t.kategori_seni_id),
    index('ix_pesilat_seni_kontingen').on(t.kontingen_id),
    tsCheck('ck_pesilat_seni_created_at', t.created_at),
    tsCheck('ck_pesilat_seni_updated_at', t.updated_at),
  ],
)

export const anggotaSeni = sqliteTable(
  'anggota_seni',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    created_at: text('created_at'),
    updated_at: text('updated_at'),
    nama: text('nama').notNull(),
    pesilat_seni_id: integer('pesilat_seni_id')
      .notNull()
      .references(() => pesilatSeni.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    /** 1-based position in a ganda/regu team (legacy table had no order column). */
    urutan: integer('urutan').notNull().default(1),
  },
  (t) => [
    uniqueIndex('ux_anggota_seni_pesilat_urutan').on(t.pesilat_seni_id, t.urutan),
    tsCheck('ck_anggota_seni_created_at', t.created_at),
    tsCheck('ck_anggota_seni_updated_at', t.updated_at),
  ],
)

/** Legacy table name is plural (`officials`); kept for compatibility. */
export const officials = sqliteTable(
  'officials',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    created_at: text('created_at'),
    updated_at: text('updated_at'),
    nama: text('nama').notNull(),
    kontingen_id: integer('kontingen_id').references(() => kontingen.id, {
      onDelete: 'cascade',
      onUpdate: 'cascade',
    }),
    jabatan_id: integer('jabatan_id').references(() => jabatan.id, {
      onDelete: 'cascade',
      onUpdate: 'cascade',
    }),
    tournament_id: integer('tournament_id')
      .notNull()
      .references(() => tournament.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
  },
  (t) => [
    index('ix_officials_tournament').on(t.tournament_id),
    tsCheck('ck_officials_created_at', t.created_at),
    tsCheck('ck_officials_updated_at', t.updated_at),
  ],
)

/* ------------------------------------------------------------------------- */
/* Global key/value settings (TEMPLATE_BAGAN, TEMPLATE_TANDING)               */
/* ------------------------------------------------------------------------- */

export const settings = sqliteTable(
  'settings',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    created_at: text('created_at'),
    updated_at: text('updated_at'),
    setting_type: text('setting_type').notNull(),
    setting_value: text('setting_value'),
  },
  (t) => [
    uniqueIndex('ux_settings_setting_type').on(t.setting_type),
    tsCheck('ck_settings_created_at', t.created_at),
    tsCheck('ck_settings_updated_at', t.updated_at),
  ],
)

/* ------------------------------------------------------------------------- */
/* Draws                                                                      */
/* ------------------------------------------------------------------------- */

export const undian = sqliteTable(
  'undian',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    created_at: text('created_at'),
    updated_at: text('updated_at'),
    type: text('type', { enum: ['tanding', 'seni'] }).notNull(),
    tournament_id: integer('tournament_id')
      .notNull()
      .references(() => tournament.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    kelas_id: integer('kelas_id').references(() => kelas.id, {
      onDelete: 'cascade',
      onUpdate: 'cascade',
    }),
    kategori_seni_id: integer('kategori_seni_id').references(() => kategoriSeni.id, {
      onDelete: 'cascade',
      onUpdate: 'cascade',
    }),
    draw_count: integer('draw_count').notNull().default(0),
    /** Migration 1624810777842 existed on disk but was never applied to the seed. */
    is_locked: integer('is_locked').notNull().default(0),
  },
  (t) => [
    uniqueIndex('ux_undian_tanding')
      .on(t.tournament_id, t.kelas_id)
      .where(sql`${t.type} = 'tanding'`),
    uniqueIndex('ux_undian_seni')
      .on(t.tournament_id, t.kategori_seni_id)
      .where(sql`${t.type} = 'seni'`),
    index('ix_undian_tournament').on(t.tournament_id),
    boolCheck('ck_undian_is_locked', t.is_locked),
    enumCheck('ck_undian_type', t.type, ['tanding', 'seni']),
    check(
      'ck_undian_exactly_one_kategori',
      sql`(${t.type} = 'tanding' AND ${t.kelas_id} IS NOT NULL AND ${t.kategori_seni_id} IS NULL)
        OR (${t.type} = 'seni' AND ${t.kategori_seni_id} IS NOT NULL AND ${t.kelas_id} IS NULL)`,
    ),
    tsCheck('ck_undian_created_at', t.created_at),
    tsCheck('ck_undian_updated_at', t.updated_at),
  ],
)

export const pesertaUndian = sqliteTable(
  'peserta_undian',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    created_at: text('created_at'),
    updated_at: text('updated_at'),
    undian_id: integer('undian_id')
      .notNull()
      .references(() => undian.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    pesilat_id: integer('pesilat_id').references(() => pesilat.id, {
      onDelete: 'cascade',
      onUpdate: 'cascade',
    }),
    pesilat_seni_id: integer('pesilat_seni_id').references(() => pesilatSeni.id, {
      onDelete: 'cascade',
      onUpdate: 'cascade',
    }),
    nomor_undian: integer('nomor_undian').notNull(),
  },
  (t) => [
    uniqueIndex('ux_peserta_undian_nomor').on(t.undian_id, t.nomor_undian),
    index('ix_peserta_undian_undian').on(t.undian_id),
    check(
      'ck_peserta_undian_exactly_one_peserta',
      sql`(${t.pesilat_id} IS NULL) <> (${t.pesilat_seni_id} IS NULL)`,
    ),
    tsCheck('ck_peserta_undian_created_at', t.created_at),
    tsCheck('ck_peserta_undian_updated_at', t.updated_at),
  ],
)

/* ------------------------------------------------------------------------- */
/* Tanding matches + bracket                                                  */
/* ------------------------------------------------------------------------- */

export const pertandingan = sqliteTable(
  'pertandingan',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    created_at: text('created_at'),
    updated_at: text('updated_at'),
    /**
     * Realtime v2 state version (docs/REALTIME_V2.md §5). Monotonically bumped
     * in the same transaction as every accepted mutation; 0 for rows that
     * predate v2. Clients drop frames with `version <= known` and `sync` on a
     * gap. Integer because the wire contract carries a JS number.
     */
    version: integer('version').notNull().default(0),
    tanggal_pertandingan: text('tanggal_pertandingan'),
    skor_merah: integer('skor_merah'),
    skor_biru: integer('skor_biru'),
    pemenang: text('pemenang', { enum: ['MERAH', 'BIRU', '-'] }),
    /** Canonical enum; the raw label is kept in `alasan_kemenangan_label`. */
    alasan_kemenangan: text('alasan_kemenangan', {
      enum: [
        'MENANG_ANGKA',
        'MENANG_TEKNIK',
        'MENANG_MUTLAK',
        'MENANG_WMP',
        'MENANG_UNDUR_DIRI',
        'MENANG_DISKUALIFIKASI',
        'MENANG_BYE',
        'LAINNYA',
      ],
    }),
    alasan_kemenangan_label: text('alasan_kemenangan_label'),
    status: text('status', { enum: ['BELUM_DIMULAI', 'BERJALAN', 'SELESAI'] })
      .notNull()
      .default('BELUM_DIMULAI'),
    tournament_id: integer('tournament_id')
      .notNull()
      .references(() => tournament.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    kelas_id: integer('kelas_id')
      .notNull()
      .references(() => kelas.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    /** Bracket round: 1 = kualifikasi, 2 = semifinal, … (NOT the scoring round). */
    ronde: integer('ronde').notNull(),
    /** Scoring round (babak) 1..3 — the JSON payload's `ronde`. */
    skor_ronde: integer('skor_ronde').notNull().default(1),
    jenis: text('jenis', { enum: ['KUALIFIKASI', 'ELIMINASI'] }).notNull(),
    nomor_gelanggang: integer('nomor_gelanggang'),
    /** TEXT on purpose: printed/sorted verbatim as text by legacy (`"10" < "2"`). */
    nomor_partai: text('nomor_partai'),
    /** Optional draw history: the undian this bracket row came from. */
    undian_id: integer('undian_id').references(() => undian.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),
    /** Bracket grid position within `ronde` (1-based, left to right). */
    slot: integer('slot'),
    /** ELIMINASI feeder matches (legacy `eliminasi.pemenang_a_id/_b_id`). */
    feeder_a_id: integer('feeder_a_id').references((): any => pertandingan.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),
    feeder_b_id: integer('feeder_b_id').references((): any => pertandingan.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),
    /** Denormalised participants: kualifikasi red/blue for round 1. */
    peserta_merah_id: integer('peserta_merah_id').references(() => pesilat.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),
    peserta_biru_id: integer('peserta_biru_id').references(() => pesilat.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),
    /** Optional published tie-break list (`[{nomor_juri,pemenang}]` JSON). */
    hasil_seri: text('hasil_seri'),
    /** DEPRECATED legacy render cache — never read by the app; composers rebuild. */
    data_pertandingan: text('data_pertandingan'),
  },
  (t) => [
    index('ix_pertandingan_tournament_kelas_ronde').on(t.tournament_id, t.kelas_id, t.ronde),
    /**
     * Venue list (`WHERE tournament_id = ? AND nomor_gelanggang = ?
     * ORDER BY kelas_id, ronde, id`) — `/tanding/gelanggang/:n` and the live
     * screens. The trailing `kelas_id, ronde` columns let SQLite satisfy the
     * list's ORDER BY from the index instead of a temp B-tree (the old
     * `(tournament_id, nomor_gelanggang)` index could not).
     */
    index('ix_pertandingan_tournament_gelanggang').on(
      t.tournament_id,
      t.nomor_gelanggang,
      t.kelas_id,
      t.ronde,
    ),
    index('ix_pertandingan_undian').on(t.undian_id),
    enumCheck('ck_pertandingan_status', t.status, ['BELUM_DIMULAI', 'BERJALAN', 'SELESAI']),
    enumCheck('ck_pertandingan_jenis', t.jenis, ['KUALIFIKASI', 'ELIMINASI']),
    enumCheck('ck_pertandingan_pemenang', t.pemenang, ['MERAH', 'BIRU', '-']),
    enumCheck('ck_pertandingan_alasan_kemenangan', t.alasan_kemenangan, [
      'MENANG_ANGKA',
      'MENANG_TEKNIK',
      'MENANG_MUTLAK',
      'MENANG_WMP',
      'MENANG_UNDUR_DIRI',
      'MENANG_DISKUALIFIKASI',
      'MENANG_BYE',
      'LAINNYA',
    ]),
    uniqueIndex('ux_pertandingan_slot')
      .on(t.tournament_id, t.kelas_id, t.ronde, t.nomor_partai)
      .where(sql`${t.nomor_partai} IS NOT NULL`),
    check('ck_pertandingan_ronde', sql`${t.ronde} >= 1`),
    check('ck_pertandingan_skor_ronde', sql`${t.skor_ronde} BETWEEN 1 AND 3`),
    tsCheck('ck_pertandingan_tanggal', t.tanggal_pertandingan),
    tsCheck('ck_pertandingan_created_at', t.created_at),
    tsCheck('ck_pertandingan_updated_at', t.updated_at),
  ],
)

export const kualifikasi = sqliteTable(
  'kualifikasi',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    created_at: text('created_at'),
    updated_at: text('updated_at'),
    merah_id: integer('merah_id').references(() => pesilat.id, {
      onDelete: 'cascade',
      onUpdate: 'cascade',
    }),
    biru_id: integer('biru_id').references(() => pesilat.id, {
      onDelete: 'cascade',
      onUpdate: 'cascade',
    }),
    pertandingan_id: integer('pertandingan_id')
      .notNull()
      .references(() => pertandingan.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
  },
  (t) => [
    uniqueIndex('ux_kualifikasi_pertandingan').on(t.pertandingan_id),
    tsCheck('ck_kualifikasi_created_at', t.created_at),
    tsCheck('ck_kualifikasi_updated_at', t.updated_at),
  ],
)

export const eliminasi = sqliteTable(
  'eliminasi',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    created_at: text('created_at'),
    updated_at: text('updated_at'),
    pertandingan_id: integer('pertandingan_id')
      .notNull()
      .references(() => pertandingan.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    /**
     * Child **pertandingan** ids (legacy naming trap: not pesilat ids).
     * `pemenang_a_id` is the red feeder, `pemenang_b_id` the blue feeder.
     */
    pemenang_a_id: integer('pemenang_a_id')
      .notNull()
      .references(() => pertandingan.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    pemenang_b_id: integer('pemenang_b_id')
      .notNull()
      .references(() => pertandingan.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
  },
  (t) => [
    uniqueIndex('ux_eliminasi_pertandingan').on(t.pertandingan_id),
    tsCheck('ck_eliminasi_created_at', t.created_at),
    tsCheck('ck_eliminasi_updated_at', t.updated_at),
  ],
)

/* ------------------------------------------------------------------------- */
/* Seni matches                                                               */
/* ------------------------------------------------------------------------- */

export const pertandinganSeni = sqliteTable(
  'pertandingan_seni',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    created_at: text('created_at'),
    updated_at: text('updated_at'),
    /** Realtime v2 state version — see `pertandingan.version`. */
    version: integer('version').notNull().default(0),
    tanggal_pertandingan: text('tanggal_pertandingan'),
    /** Scalar published total (legacy wrote a number into a varchar). */
    skor_akhir: integer('skor_akhir'),
    /** Full published `skor_akhir` object (`{juriTeratas,…}`) as legacy emitted it. */
    skor_akhir_detail: text('skor_akhir_detail'),
    diskualifikasi: integer('diskualifikasi').notNull().default(0),
    status: text('status', { enum: ['BELUM_DIMULAI', 'BERJALAN', 'SELESAI'] })
      .notNull()
      .default('BELUM_DIMULAI'),
    tournament_id: integer('tournament_id')
      .notNull()
      .references(() => tournament.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    /** Legacy column name is `kategori_id` (it points at `kategori_seni.id`). */
    kategori_id: integer('kategori_id')
      .notNull()
      .references(() => kategoriSeni.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    nomor_pool: integer('nomor_pool'),
    peserta_undian_id: integer('peserta_undian_id').references(() => pesertaUndian.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),
    /** TEXT on purpose: legacy printed/sorted it verbatim. */
    nomor_penampil: text('nomor_penampil'),
    pesilat_seni_id: integer('pesilat_seni_id')
      .notNull()
      .references(() => pesilatSeni.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    /** Legacy initialised `data_pertandingan` lazily on "Mulai". */
    is_initialised: integer('is_initialised').notNull().default(0),
    /** DEPRECATED legacy render cache — never read by the app; composers rebuild. */
    data_pertandingan: text('data_pertandingan'),
  },
  (t) => [
    uniqueIndex('ux_pertandingan_seni_slot').on(t.tournament_id, t.kategori_id, t.pesilat_seni_id),
    index('ix_pertandingan_seni_tournament_kategori_pool').on(
      t.tournament_id,
      t.kategori_id,
      t.nomor_pool,
    ),
    /**
     * Pool-wide lookups that do not filter a category: `GET /seni/pool/:n`
     * (`WHERE tournament_id = ? AND nomor_pool = ?`) and
     * `findPertandinganSeniAktif` (adds `status = 'BERJALAN'`). The
     * category-first index above cannot serve a `nomor_pool` predicate.
     */
    index('ix_pertandingan_seni_tournament_pool').on(t.tournament_id, t.nomor_pool),
    enumCheck('ck_pertandingan_seni_status', t.status, ['BELUM_DIMULAI', 'BERJALAN', 'SELESAI']),
    boolCheck('ck_pertandingan_seni_diskualifikasi', t.diskualifikasi),
    boolCheck('ck_pertandingan_seni_initialised', t.is_initialised),
    tsCheck('ck_pertandingan_seni_tanggal', t.tanggal_pertandingan),
    tsCheck('ck_pertandingan_seni_created_at', t.created_at),
    tsCheck('ck_pertandingan_seni_updated_at', t.updated_at),
  ],
)

/* ------------------------------------------------------------------------- */
/* Normalised scores                                                          */
/* ------------------------------------------------------------------------- */

/**
 * One tanding score entry, exactly the legacy `Nilai` object:
 * `{sudut,ronde,indikator,nilai,nilaiString?}` pushed by a judge.
 *
 * `nilai_string` keeps the **JSON-encoded** original scalar because the legacy
 * column is a union (`3` number vs `"1+3"` string) and the juri display prints
 * it verbatim. It is NULL when the legacy entry had no `nilaiString` key at all
 * (a real capture quirk: socket `input-skor` sends `{sudut,nilai,ronde}`).
 */
export const tandingPenilaian = sqliteTable(
  'tanding_penilaian',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    pertandingan_id: integer('pertandingan_id')
      .notNull()
      .references(() => pertandingan.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    juri_no: integer('juri_no').notNull(),
    sudut: text('sudut', { enum: ['merah', 'biru'] }).notNull(),
    ronde: integer('ronde').notNull(),
    /** NULL = the legacy entry had no `indikator` key (socket capture quirk). */
    indikator: text('indikator', { enum: ['+', '-'] }),
    nilai: integer('nilai').notNull(),
    /** JSON-encoded number|string (see column comment). */
    nilai_string: text('nilai_string'),
    /** Insertion order within `dewanJuri[juri_no].penilaian` (0-based). */
    posisi: integer('posisi').notNull(),
  },
  (t) => [
    index('ix_tanding_penilaian_match_juri').on(t.pertandingan_id, t.juri_no, t.posisi),
    enumCheck('ck_tanding_penilaian_sudut', t.sudut, ['merah', 'biru']),
    check('ck_tanding_penilaian_indikator', sql`${t.indikator} IS NULL OR ${t.indikator} IN ('+', '-')`),
    check('ck_tanding_penilaian_juri', sql`${t.juri_no} BETWEEN 1 AND 5`),
    check('ck_tanding_penilaian_ronde', sql`${t.ronde} BETWEEN 1 AND 3`),
  ],
)

/**
 * Normalised seni score components. `kind` discriminates the legacy juror tree:
 *
 *  - `daftar_nilai`   tunggal/regu jurus base value   component=`<nomorJurus>`, value=jumlahNilai
 *  - `pengurangan`    tunggal/regu penalty per jurus  component=`<nomorJurus>`, value=-1
 *  - `hukuman`        tunggal/regu sanction           component=`<kategori>`, value=-5|-10
 *  - `kemantapan`     tunggal/regu stability          component=NULL, value=number
 *  - `ganda_hukuman`  ganda penalty counter           component=`<key>`, value=count
 *  - `ganda_nilai`    ganda component score           component=serang_bela|kemantapan|penghayatan
 *  - `diskualifikasi` juror DIS flag                  component=NULL, value=1
 */
export const seniPenilaian = sqliteTable(
  'seni_penilaian',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    pertandingan_seni_id: integer('pertandingan_seni_id')
      .notNull()
      .references(() => pertandinganSeni.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    juri_no: integer('juri_no').notNull(),
    kind: text('kind', {
      enum: [
        'daftar_nilai',
        'pengurangan',
        'hukuman',
        'kemantapan',
        'ganda_hukuman',
        'ganda_nilai',
        'diskualifikasi',
      ],
    }).notNull(),
    component: text('component'),
    value: integer('value').notNull(),
    /** Insertion order for repeated entries (pengurangan/hukuman). */
    posisi: integer('posisi').notNull().default(0),
  },
  (t) => [
    index('ix_seni_penilaian_match_juri').on(t.pertandingan_seni_id, t.juri_no, t.kind, t.posisi),
    enumCheck('ck_seni_penilaian_kind', t.kind, [
      'daftar_nilai',
      'pengurangan',
      'hukuman',
      'kemantapan',
      'ganda_hukuman',
      'ganda_nilai',
      'diskualifikasi',
    ]),
    check('ck_seni_penilaian_juri', sql`${t.juri_no} BETWEEN 1 AND 5`),
  ],
)

/* ------------------------------------------------------------------------- */
/* Realtime v2 — server-authoritative timer                                   */
/* ------------------------------------------------------------------------- */

/**
 * Persisted live timer (docs/REALTIME_V2.md §6). One row per match at most.
 *
 * `match_type` is part of the primary key because `pertandingan` and
 * `pertandingan_seni` have independent AUTOINCREMENT id sequences: match 13
 * can exist in both tables and they are unrelated matches.
 *
 * Deliberately **FK-free**: the row points at one of two different match
 * tables (a polymorphic reference), which SQLite cannot express as a single
 * FOREIGN KEY, and a trigger-maintained copy would add a write to every match
 * mutation. The trade-off is that deleting/regenerating a match must call
 * `clearMatchTimer()` (`src/db/live-repos.ts`); a stale row is otherwise
 * harmless because reads are always keyed by `(match_type, pertandingan_id)`
 * and ids are AUTOINCREMENT (never reused in practice).
 *
 * `updated_at` is the opaque timestamp of the last write (part of
 * `LiveTimer`); it intentionally has no format CHECK so the protocol layer can
 * store whatever clock the timer command produced.
 */
export const matchTimer = sqliteTable(
  'match_timer',
  {
    /** Which match table `pertandingan_id` points into: 'tanding' | 'seni'. */
    match_type: text('match_type', { enum: ['tanding', 'seni'] }).notNull(),
    pertandingan_id: integer('pertandingan_id').notNull(),
    mode: text('mode', { enum: ['countdown', 'countup'] }).notNull(),
    running: integer('running').notNull().default(0),
    /** Epoch ms when the current run started; 0 when stopped. */
    started_at: integer('started_at').notNull().default(0),
    /** Countdown length (tanding) or accumulated elapsed seconds (seni). */
    duration_seconds: integer('duration_seconds').notNull().default(0),
    updated_at: text('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.match_type, t.pertandingan_id] }),
    enumCheck('ck_match_timer_match_type', t.match_type, ['tanding', 'seni']),
    enumCheck('ck_match_timer_mode', t.mode, ['countdown', 'countup']),
    boolCheck('ck_match_timer_running', t.running),
    check('ck_match_timer_started_at', sql`${t.started_at} >= 0`),
    check('ck_match_timer_duration', sql`${t.duration_seconds} >= 0`),
  ],
)

/* ------------------------------------------------------------------------- */
/* Legacy reference salvage                                                   */
/* ------------------------------------------------------------------------- */

/**
 * Values that the frozen JSON payloads still embed for rows whose parent was
 * hard-deleted in the legacy DB. Today only `kontingen#5.tournament_id = 3`
 * (tournament 3 was deleted; the payload fixture still prints `3`).
 */
export const legacyRef = sqliteTable(
  'legacy_ref',
  {
    entity: text('entity').notNull(),
    row_id: integer('row_id').notNull(),
    field: text('field').notNull(),
    value: integer('value').notNull(),
  },
  (t) => [primaryKey({ columns: [t.entity, t.row_id, t.field] })],
)

/* ------------------------------------------------------------------------- */
/* Inferred row types                                                         */
/* ------------------------------------------------------------------------- */

export type Tournament = typeof tournament.$inferSelect
export type Kelas = typeof kelas.$inferSelect
export type KategoriSeni = typeof kategoriSeni.$inferSelect
export type Kontingen = typeof kontingen.$inferSelect
export type Jabatan = typeof jabatan.$inferSelect
export type Pesilat = typeof pesilat.$inferSelect
export type PesilatSeni = typeof pesilatSeni.$inferSelect
export type AnggotaSeni = typeof anggotaSeni.$inferSelect
export type Official = typeof officials.$inferSelect
export type Setting = typeof settings.$inferSelect
export type Undian = typeof undian.$inferSelect
export type PesertaUndian = typeof pesertaUndian.$inferSelect
export type Pertandingan = typeof pertandingan.$inferSelect
export type Kualifikasi = typeof kualifikasi.$inferSelect
export type Eliminasi = typeof eliminasi.$inferSelect
export type PertandinganSeni = typeof pertandinganSeni.$inferSelect
export type TandingPenilaian = typeof tandingPenilaian.$inferSelect
export type SeniPenilaian = typeof seniPenilaian.$inferSelect
export type MatchTimerRow = typeof matchTimer.$inferSelect
export type LegacyRef = typeof legacyRef.$inferSelect

/** Full schema object for `drizzle(client, { schema })`. */
export const schema = {
  tournament,
  kelas,
  kategoriSeni,
  kontingen,
  jabatan,
  pesilat,
  pesilatSeni,
  anggotaSeni,
  officials,
  settings,
  undian,
  pesertaUndian,
  pertandingan,
  kualifikasi,
  eliminasi,
  pertandinganSeni,
  tandingPenilaian,
  seniPenilaian,
  matchTimer,
  legacyRef,
}

export type Schema = typeof schema
