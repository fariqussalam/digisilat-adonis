import { getTableColumns, relations, sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

const TS_FORMAT = "'????-??-?? ??:??:??'"

function tsCheck(name: string, column: unknown) {
  // `column` is a Drizzle column; the cast keeps the helper generic.
  return check(name, sql`${column} IS NULL OR ${column} GLOB ${sql.raw(TS_FORMAT)}`)
}

function boolCheck(name: string, column: unknown) {
  return check(name, sql`${column} IN (0, 1)`)
}

function enumCheck(name: string, column: unknown, values: readonly string[]) {
  const list = values.map((v) => `'${v.replaceAll("'", "''")}'`).join(', ')
  return check(name, sql`${column} IN (${sql.raw(list)})`)
}

export const tournament = sqliteTable(
  'tournament',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    created_at: text('created_at'),
    updated_at: text('updated_at'),
    nama: text('nama').notNull(),
    tempat: text('tempat'),
    waktu: text('waktu'),
    logo_1: text('logo_1'),
    logo_2: text('logo_2'),
    jumlah_gelanggang: integer('jumlah_gelanggang'),
    jumlah_pool: integer('jumlah_pool'),
  },
  (t) => [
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
    tournament_id: integer('tournament_id')
      .notNull()
      .references(() => tournament.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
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
    tournament_id: integer('tournament_id')
      .notNull()
      .references(() => tournament.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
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
    urutan: integer('urutan').notNull().default(1),
  },
  (t) => [
    uniqueIndex('ux_anggota_seni_pesilat_urutan').on(t.pesilat_seni_id, t.urutan),
    tsCheck('ck_anggota_seni_created_at', t.created_at),
    tsCheck('ck_anggota_seni_updated_at', t.updated_at),
  ],
)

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

export const pertandingan = sqliteTable(
  'pertandingan',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    created_at: text('created_at'),
    updated_at: text('updated_at'),
    version: integer('version').notNull().default(0),
    tanggal_pertandingan: text('tanggal_pertandingan'),
    skor_merah: integer('skor_merah'),
    skor_biru: integer('skor_biru'),
    pemenang: text('pemenang', { enum: ['MERAH', 'BIRU'] }),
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
    status: text('status', { enum: ['BELUM_DIMULAI', 'BERJALAN', 'SELESAI'] })
      .notNull()
      .default('BELUM_DIMULAI'),
    tournament_id: integer('tournament_id')
      .notNull()
      .references(() => tournament.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    kelas_id: integer('kelas_id')
      .notNull()
      .references(() => kelas.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    ronde: integer('ronde').notNull(),
    skor_ronde: integer('skor_ronde').notNull().default(1),
    jenis: text('jenis', { enum: ['KUALIFIKASI', 'ELIMINASI'] }).notNull(),
    nomor_gelanggang: integer('nomor_gelanggang'),
    nomor_partai: integer('nomor_partai'),
    undian_id: integer('undian_id').references(() => undian.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),
    slot: integer('slot'),
    feeder_a_id: integer('feeder_a_id').references((): any => pertandingan.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),
    feeder_b_id: integer('feeder_b_id').references((): any => pertandingan.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),
    peserta_merah_id: integer('peserta_merah_id').references(() => pesilat.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),
    peserta_biru_id: integer('peserta_biru_id').references(() => pesilat.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),
    hasil_seri: text('hasil_seri'),
    dimulai_pada: text('dimulai_pada'),
  },
  (t) => [
    index('ix_pertandingan_tournament_kelas_ronde').on(t.tournament_id, t.kelas_id, t.ronde),
    index('ix_pertandingan_tournament_gelanggang').on(
      t.tournament_id,
      t.nomor_gelanggang,
      t.kelas_id,
      t.ronde,
    ),
    index('ix_pertandingan_undian').on(t.undian_id),
    enumCheck('ck_pertandingan_status', t.status, ['BELUM_DIMULAI', 'BERJALAN', 'SELESAI']),
    enumCheck('ck_pertandingan_jenis', t.jenis, ['KUALIFIKASI', 'ELIMINASI']),
    enumCheck('ck_pertandingan_pemenang', t.pemenang, ['MERAH', 'BIRU']),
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
    tsCheck('ck_pertandingan_dimulai_pada', t.dimulai_pada),
    tsCheck('ck_pertandingan_created_at', t.created_at),
    tsCheck('ck_pertandingan_updated_at', t.updated_at),
  ],
)

export const pertandinganSeni = sqliteTable(
  'pertandingan_seni',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    created_at: text('created_at'),
    updated_at: text('updated_at'),
    version: integer('version').notNull().default(0),
    tanggal_pertandingan: text('tanggal_pertandingan'),
    skor_akhir: integer('skor_akhir'),
    skor_akhir_detail: text('skor_akhir_detail'),
    diskualifikasi: integer('diskualifikasi').notNull().default(0),
    status: text('status', { enum: ['BELUM_DIMULAI', 'BERJALAN', 'SELESAI'] })
      .notNull()
      .default('BELUM_DIMULAI'),
    tournament_id: integer('tournament_id')
      .notNull()
      .references(() => tournament.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    kategori_id: integer('kategori_id')
      .notNull()
      .references(() => kategoriSeni.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    nomor_pool: integer('nomor_pool'),
    peserta_undian_id: integer('peserta_undian_id').references(() => pesertaUndian.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),
    nomor_penampil: integer('nomor_penampil'),
    pesilat_seni_id: integer('pesilat_seni_id')
      .notNull()
      .references(() => pesilatSeni.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    is_initialised: integer('is_initialised').notNull().default(0),
  },
  (t) => [
    uniqueIndex('ux_pertandingan_seni_slot').on(t.tournament_id, t.kategori_id, t.pesilat_seni_id),
    index('ix_pertandingan_seni_tournament_kategori_pool').on(
      t.tournament_id,
      t.kategori_id,
      t.nomor_pool,
    ),
    index('ix_pertandingan_seni_tournament_pool').on(t.tournament_id, t.nomor_pool),
    enumCheck('ck_pertandingan_seni_status', t.status, ['BELUM_DIMULAI', 'BERJALAN', 'SELESAI']),
    boolCheck('ck_pertandingan_seni_diskualifikasi', t.diskualifikasi),
    boolCheck('ck_pertandingan_seni_initialised', t.is_initialised),
    tsCheck('ck_pertandingan_seni_tanggal', t.tanggal_pertandingan),
    tsCheck('ck_pertandingan_seni_created_at', t.created_at),
    tsCheck('ck_pertandingan_seni_updated_at', t.updated_at),
  ],
)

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
    indikator: text('indikator', { enum: ['+', '-'] }),
    nilai: integer('nilai').notNull(),
    nilai_string: text('nilai_string'),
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

export const matchTimer = sqliteTable(
  'match_timer',
  {
    match_type: text('match_type', { enum: ['tanding', 'seni'] }).notNull(),
    pertandingan_id: integer('pertandingan_id').notNull(),
    mode: text('mode', { enum: ['countdown', 'countup'] }).notNull(),
    running: integer('running').notNull().default(0),
    started_at: integer('started_at').notNull().default(0),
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

export const tournamentColumns = {
  ...getTableColumns(tournament),
  jadwal_generated: sql<number>`exists(select 1 from pertandingan p where p.tournament_id = "tournament"."id")`.mapWith(Number),
  jadwal_seni_generated: sql<number>`exists(select 1 from pertandingan_seni s where s.tournament_id = "tournament"."id")`.mapWith(Number),
}
export type Tournament = typeof tournament.$inferSelect & { jadwal_generated: number; jadwal_seni_generated: number }
export type Kelas = typeof kelas.$inferSelect
export type KategoriSeni = typeof kategoriSeni.$inferSelect
export type Kontingen = typeof kontingen.$inferSelect
export type Jabatan = typeof jabatan.$inferSelect
export type Pesilat = typeof pesilat.$inferSelect
export type PesilatSeni = typeof pesilatSeni.$inferSelect
export type Official = typeof officials.$inferSelect
export type Undian = typeof undian.$inferSelect
export type PesertaUndian = typeof pesertaUndian.$inferSelect
export type Pertandingan = typeof pertandingan.$inferSelect
export type PertandinganSeni = typeof pertandinganSeni.$inferSelect
export type TandingPenilaian = typeof tandingPenilaian.$inferSelect
export type SeniPenilaian = typeof seniPenilaian.$inferSelect

const pesilatRelations = relations(pesilat, ({ one }) => ({
  kelas: one(kelas, { fields: [pesilat.kelas_id], references: [kelas.id] }),
  kontingen: one(kontingen, { fields: [pesilat.kontingen_id], references: [kontingen.id] }),
}))

const pesilatSeniRelations = relations(pesilatSeni, ({ one }) => ({
  kategori_seni: one(kategoriSeni, { fields: [pesilatSeni.kategori_seni_id], references: [kategoriSeni.id] }),
  kontingen: one(kontingen, { fields: [pesilatSeni.kontingen_id], references: [kontingen.id] }),
}))

const officialsRelations = relations(officials, ({ one }) => ({
  jabatan: one(jabatan, { fields: [officials.jabatan_id], references: [jabatan.id] }),
  kontingen: one(kontingen, { fields: [officials.kontingen_id], references: [kontingen.id] }),
}))

const pesertaUndianRelations = relations(pesertaUndian, ({ one }) => ({
  pesilat: one(pesilat, { fields: [pesertaUndian.pesilat_id], references: [pesilat.id] }),
  pesilat_seni: one(pesilatSeni, { fields: [pesertaUndian.pesilat_seni_id], references: [pesilatSeni.id] }),
}))

const pertandinganSeniRelations = relations(pertandinganSeni, ({ one }) => ({
  kategori: one(kategoriSeni, { fields: [pertandinganSeni.kategori_id], references: [kategoriSeni.id] }),
  pesilat: one(pesilatSeni, { fields: [pertandinganSeni.pesilat_seni_id], references: [pesilatSeni.id] }),
}))

const pertandinganRelations = relations(pertandingan, ({ one }) => ({
  kelas: one(kelas, { fields: [pertandingan.kelas_id], references: [kelas.id] }),
  merah: one(pesilat, { fields: [pertandingan.peserta_merah_id], references: [pesilat.id], relationName: 'merah' }),
  biru: one(pesilat, { fields: [pertandingan.peserta_biru_id], references: [pesilat.id], relationName: 'biru' }),
}))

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
  undian,
  pesertaUndian,
  pertandingan,
  pertandinganSeni,
  tandingPenilaian,
  seniPenilaian,
  matchTimer,
  pesilatRelations,
  pesilatSeniRelations,
  officialsRelations,
  pertandinganRelations,
  pertandinganSeniRelations,
  pesertaUndianRelations,
}

export type Schema = typeof schema
