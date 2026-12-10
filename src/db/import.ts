/**
 * `bun run db:import [--from PATH] [--out PATH] [--report PATH]`
 *
 * Imports the legacy AdonisJS SQLite database into the cleaned rewrite schema.
 *
 * Defaults:
 *   --from   fixtures/legacy/db/digisilat.seed.sqlite   (26 migrations applied)
 *   --out    config.paths.dbFile  (data/digisilat.sqlite)
 *   --report data/migration_report.json
 *
 * What it does (audit 02 §9/§10.4, rewrite plan §4.3):
 *   1. recreates the target schema by running the Drizzle migrations;
 *   2. copies every legacy data table preserving ids, created_at/updated_at and
 *      the two `settings` template values;
 *   3. drops the known-bad rows (`kelas#1`, `kategori_seni#16`, `pesilat#2`,
 *      `pertandingan#11`) and neutralises references to the hard-deleted
 *      tournament 3. `kontingen#5` is kept (the frozen JSON payloads embed it)
 *      with `tournament_id = NULL`; the original `3` is stored in `legacy_ref`;
 *   4. normalises enums/booleans: statuses, `alasan_kemenangan` (+ raw label),
 *      tanding `jenis`, seni `jenis`, `undian.type`, `pemenang`, 0/1 booleans;
 *   5. parses both `data_pertandingan` JSON blobs into `tanding_penilaian` /
 *      `seni_penilaian` rows while keeping match-level state columns;
 *   6. runs `PRAGMA foreign_key_check` + `integrity_check`, writes
 *      `migration_report.json` and exits non-zero on FK violations.
 */
import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { config } from '../config'
import { openDatabase } from './client'
import { runMigrations } from './migrate'
import { nowStamp } from './time'

/* ------------------------------------------------------------------------- */
/* CLI                                                                        */
/* ------------------------------------------------------------------------- */

interface Options {
  from: string
  out: string
  report: string
}

function parseArgs(argv: string[]): Options {
  const opts: Options = {
    from: join(config.paths.fixtures, 'db', 'digisilat.seed.sqlite'),
    out: config.paths.dbFile,
    report: join(config.paths.data, 'migration_report.json'),
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    const [flag, inline] = arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined]
    const take = () => inline ?? argv[++i]
    if (flag === '--from') opts.from = resolve(take()!)
    else if (flag === '--out') opts.out = resolve(take()!)
    else if (flag === '--report') opts.report = resolve(take()!)
    else if (flag === '--help' || flag === '-h') {
      console.log('usage: bun run db:import [--from PATH] [--out PATH] [--report PATH]')
      process.exit(0)
    } else {
      throw new Error(`unknown argument: ${arg}`)
    }
  }
  return opts
}

/* ------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* ------------------------------------------------------------------------- */

type Row = Record<string, unknown>

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asInt(value: unknown, fallback: number | null = null): number | null {
  if (value === null || value === undefined || value === '') return fallback
  const n = typeof value === 'number' ? value : Number.parseInt(String(value), 10)
  return Number.isFinite(n) ? Math.trunc(n) : fallback
}

function asBool01(value: unknown): number {
  if (value === true || value === 1 || value === '1' || value === 'true') return 1
  return 0
}


/* ------------------------------------------------------------------------- */
/* Enum normalisation                                                         */
/* ------------------------------------------------------------------------- */

const STATUSES = new Set(['BELUM_DIMULAI', 'BERJALAN', 'SELESAI'])

function normaliseStatus(raw: unknown): { value: 'BELUM_DIMULAI' | 'BERJALAN' | 'SELESAI'; changed: boolean } {
  const text = String(raw ?? '').trim().toUpperCase()
  if (!text) return { value: 'BELUM_DIMULAI', changed: true }
  // The enum file declared SEMENTARA_BERJALAN; the data/runtime used BERJALAN.
  if (text === 'SEMENTARA_BERJALAN' || text === 'SEDANG_BERJALAN') return { value: 'BERJALAN', changed: true }
  if (STATUSES.has(text)) return { value: text as 'BELUM_DIMULAI' | 'BERJALAN' | 'SELESAI', changed: text !== String(raw) }
  return { value: 'BELUM_DIMULAI', changed: true }
}

type AlasanCanonical =
  | 'MENANG_ANGKA'
  | 'MENANG_TEKNIK'
  | 'MENANG_MUTLAK'
  | 'MENANG_WMP'
  | 'MENANG_UNDUR_DIRI'
  | 'MENANG_DISKUALIFIKASI'
  | 'MENANG_BYE'
  | 'LAINNYA'

const ALASAN_BY_NORMALISED: Record<string, AlasanCanonical> = {
  'menang angka': 'MENANG_ANGKA',
  'menang teknik': 'MENANG_TEKNIK',
  'menang teknk': 'MENANG_TEKNIK', // seeded typo for "Teknik"
  'menang tehnik': 'MENANG_TEKNIK',
  'menang mutlak': 'MENANG_MUTLAK',
  'menang wmp': 'MENANG_WMP',
  'menang w.m.p': 'MENANG_WMP',
  'menang w m p': 'MENANG_WMP',
  'menang undur diri': 'MENANG_UNDUR_DIRI',
  'menang diskualifikasi': 'MENANG_DISKUALIFIKASI',
  'menang bye': 'MENANG_BYE',
}

const CANONICAL_ALASAN = new Set<AlasanCanonical>([
  'MENANG_ANGKA',
  'MENANG_TEKNIK',
  'MENANG_MUTLAK',
  'MENANG_WMP',
  'MENANG_UNDUR_DIRI',
  'MENANG_DISKUALIFIKASI',
  'MENANG_BYE',
  'LAINNYA',
])

function normaliseAlasan(raw: unknown): {
  canonical: AlasanCanonical | null
  label: string | null
  changed: boolean
} {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return { canonical: null, label: null, changed: false }
  }
  const label = String(raw)
  const probe = label.trim().toLowerCase().replace(/\s+/g, ' ')
  if (CANONICAL_ALASAN.has(probe.toUpperCase() as AlasanCanonical)) {
    return { canonical: probe.toUpperCase() as AlasanCanonical, label, changed: label !== probe.toUpperCase() }
  }
  const canonical = ALASAN_BY_NORMALISED[probe] ?? 'LAINNYA'
  return { canonical, label, changed: true }
}

function normaliseSeniJenis(raw: unknown, nama: unknown): { value: 'TUNGGAL' | 'GANDA' | 'REGU'; changed: boolean } {
  const text = String(raw ?? '').trim().toUpperCase()
  if (text === 'TUNGGAL' || text === 'GANDA' || text === 'REGU') {
    return { value: text, changed: text !== String(raw) }
  }
  // Legacy getTipeSeni() name sniff (comma-operator bug ⇒ default ganda).
  const haystack = String(nama ?? '').toLowerCase()
  const value = haystack.includes('tunggal') ? 'TUNGGAL' : haystack.includes('regu') ? 'REGU' : 'GANDA'
  return { value, changed: true }
}

function normalisePemenang(raw: unknown): { value: string | null; changed: boolean } {
  const text = String(raw ?? '').trim().toUpperCase()
  if (!text || text === '-' || text === 'NULL') return { value: null, changed: text !== '' }
  if (text === 'MERAH' || text === 'BIRU') return { value: text, changed: text !== String(raw) }
  return { value: null, changed: true }
}

/* ------------------------------------------------------------------------- */
/* Legacy type helpers                                                        */
/* ------------------------------------------------------------------------- */

interface SourceTables {
  [table: string]: Row[]
}

const LEGACY_TABLES = [
  'tournament',
  'kelas',
  'kategori_seni',
  'kontingen',
  'jabatan',
  'pesilat',
  'pesilat_seni',
  'anggota_seni',
  'officials',
  'settings',
  'undian',
  'peserta_undian',
  'pertandingan',
  'kualifikasi',
  'eliminasi',
  'pertandingan_seni',
] as const

function readSource(file: string): SourceTables {
  const source = new Database(file, { readonly: true })
  const out: SourceTables = {}
  try {
    const existing = new Set(
      source
        .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((r) => r.name),
    )
    for (const table of LEGACY_TABLES) {
      out[table] = existing.has(table)
        ? (source.query(`SELECT * FROM ${table}`).all() as Row[])
        : []
    }
  } finally {
    source.close()
  }
  return out
}

function insertRows(
  client: Database,
  table: string,
  columns: string[],
  rows: Row[],
): void {
  if (rows.length === 0) return
  const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
  const stmt = client.prepare(sql)
  for (const row of rows) {
    const values = columns.map((column) => {
      const value = row[column]
      return value === undefined ? null : (value as string | number | null)
    })
    stmt.run(...values)
  }
}

/* ------------------------------------------------------------------------- */
/* Cleanup                                                                    */
/* ------------------------------------------------------------------------- */

/**
 * Rows the importer deliberately drops (audit 02 §9.4/§10.4). Exported so the
 * DB-parity verifier can derive the expected clean counts instead of asserting
 * the pre-cleanup `fixtures/legacy/db/meta.json` counts.
 */
export const LEGACY_CLEANUP = {
  dropped: [
    { table: 'kelas', id: 1, reason: 'tournament_id is NULL (orphan master row)' },
    { table: 'kategori_seni', id: 16, reason: 'tournament_id is NULL (orphan master row)' },
    { table: 'kategori_seni', id: 3, reason: 'dangling tournament_id (tournament 3 was hard-deleted)' },
    { table: 'kontingen', id: 6, reason: 'dangling tournament_id and no surviving references' },
    { table: 'jabatan', id: 1, reason: 'dangling tournament_id (tournament 3 was hard-deleted)' },
    { table: 'pesilat', id: 2, reason: 'tournament_id is NULL (orphan master row)' },
    { table: 'pesilat', id: 3, reason: 'dangling tournament_id (tournament 3 was hard-deleted)' },
    { table: 'officials', id: 1, reason: 'dangling tournament_id (tournament 3 was hard-deleted)' },
    { table: 'pertandingan', id: 11, reason: 'orphan match: no kualifikasi/eliminasi child (jenis NULL)' },
  ],
  neutralised: [{ table: 'kontingen', id: 5, column: 'tournament_id', from: 3, to: null }],
  /** Non-legacy tables produced by normalisation (absent from meta.json). */
  derivedTables: ['tanding_penilaian', 'seni_penilaian', 'legacy_ref'],
  /** Columns whose values are normalised, not raw-copied. */
  normalisedColumns: {
    pertandingan: ['status', 'pemenang', 'alasan_kemenangan (canonical; raw label in alasan_kemenangan_label)'],
    pertandingan_seni: ['status', 'diskualifikasi', 'is_initialised'],
    tournament: ['is_active', 'jadwal_generated', 'jadwal_seni_generated'],
    kategori_seni: ['jenis'],
    undian: ['type', 'is_locked'],
  },
} as const

/** Expected clean table counts given the legacy `meta.json` counts. */
export function expectedCleanCounts(metaCounts: Record<string, number>): Record<string, number> {
  const expected = { ...metaCounts }
  for (const row of LEGACY_CLEANUP.dropped) expected[row.table] = (expected[row.table] ?? 0) - 1
  delete expected.adonis_schema
  delete expected.users
  return expected
}

export interface DroppedRow {
  table: string
  id: unknown
  reason: string
}

export interface NormalisationEntry {
  table: string
  id: unknown
  column: string
  from: unknown
  to: unknown
}

interface Cleaned {
  tables: SourceTables
  dropped: DroppedRow[]
  normalisations: NormalisationEntry[]
  neutralised: NormalisationEntry[]
  legacyRefs: Row[]
}

function cleanSeed(source: SourceTables): Cleaned {
  const dropped: DroppedRow[] = []
  const normalisations: NormalisationEntry[] = []
  const neutralised: NormalisationEntry[] = []
  const legacyRefs: Row[] = []

  const copy = (rows: Row[]) => rows.map((row) => ({ ...row }))

  const tournamentIds = new Set(source.tournament.map((row) => asInt(row.id)!))
  const kelas = copy(source.kelas)
  const kategoriSeni = copy(source.kategori_seni)
  const kontingen = copy(source.kontingen)
  const jabatan = copy(source.jabatan)
  const pesilat = copy(source.pesilat)
  const pesilatSeni = copy(source.pesilat_seni)
  const officials = copy(source.officials)
  const undian = copy(source.undian)
  const pesertaUndian = copy(source.peserta_undian)
  const pertandingan = copy(source.pertandingan)
  const kualifikasi = copy(source.kualifikasi)
  const eliminasi = copy(source.eliminasi)
  const pertandinganSeni = copy(source.pertandingan_seni)
  const anggotaSeni = copy(source.anggota_seni)
  const settings = copy(source.settings)
  const tournament = copy(source.tournament)

  /* 3a. Explicit orphan masters that have no tournament at all. */
  for (const table of [kelas, kategoriSeni, pesilat] as const) {
    for (let i = table.length - 1; i >= 0; i--) {
      if (table[i]!.tournament_id === null || table[i]!.tournament_id === undefined) {
        dropped.push({ table: table === kelas ? 'kelas' : table === kategoriSeni ? 'kategori_seni' : 'pesilat', id: table[i]!.id, reason: 'tournament_id is NULL (orphan master row)' })
        table.splice(i, 1)
      }
    }
  }

  /* 3b. The hard-deleted tournament 3: rows pointing at it are dangling. */
  const danglingTournament = (row: Row) => row.tournament_id !== null && row.tournament_id !== undefined && !tournamentIds.has(asInt(row.tournament_id)!)

  for (const [name, rows] of [
    ['officials', officials],
    ['pesilat', pesilat],
    ['jabatan', jabatan],
    ['kategori_seni', kategoriSeni],
  ] as const) {
    for (let i = rows.length - 1; i >= 0; i--) {
      if (danglingTournament(rows[i]!)) {
        dropped.push({ table: name, id: rows[i]!.id, reason: 'dangling tournament_id (tournament 3 was hard-deleted)' })
        rows.splice(i, 1)
      }
    }
  }

  const survivingPesilatIds = new Set(pesilat.map((row) => asInt(row.id)!))
  const survivingPesilatSeniIds = new Set(pesilatSeni.map((row) => asInt(row.id)!))
  const survivingOfficialKontingen = new Set(
    officials.map((row) => asInt(row.kontingen_id)).filter((id): id is number => id !== null),
  )

  for (let i = kontingen.length - 1; i >= 0; i--) {
    const row = kontingen[i]!
    if (!danglingTournament(row)) continue
    const id = asInt(row.id)!
    const referenced =
      [...pesilat].some((p) => asInt(p.kontingen_id) === id) ||
      [...pesilatSeni].some((p) => asInt(p.kontingen_id) === id) ||
      survivingOfficialKontingen.has(id) ||
      // `peserta_undian`/`pertandingan` do not reference kontingen directly.
      false
    if (referenced) {
      neutralised.push({ table: 'kontingen', id, column: 'tournament_id', from: row.tournament_id, to: null })
      legacyRefs.push({ entity: 'kontingen', row_id: id, field: 'tournament_id', value: asInt(row.tournament_id) })
      row.tournament_id = null
    } else {
      dropped.push({ table: 'kontingen', id, reason: 'dangling tournament_id and no surviving references' })
      kontingen.splice(i, 1)
    }
  }

  /* 3c. `pertandingan#11`: artefact of non-atomic generation (no child row, jenis NULL). */
  const childMatchIds = new Set<number>([
    ...kualifikasi.map((row) => asInt(row.pertandingan_id)!).filter((id) => id !== null),
    ...eliminasi.map((row) => asInt(row.pertandingan_id)!).filter((id) => id !== null),
  ])
  for (let i = pertandingan.length - 1; i >= 0; i--) {
    const row = pertandingan[i]!
    if (row.jenis === null || row.jenis === undefined || !childMatchIds.has(asInt(row.id)!)) {
      dropped.push({ table: 'pertandingan', id: row.id, reason: 'orphan match: no kualifikasi/eliminasi child (jenis NULL)' })
      pertandingan.splice(i, 1)
    }
  }

  /* 3d. Cascade-equivalent child cleanup for everything dropped above. */
  const survivingMatchIds = new Set(pertandingan.map((row) => asInt(row.id)!))
  for (let i = kualifikasi.length - 1; i >= 0; i--) {
    const row = kualifikasi[i]!
    const valid =
      survivingMatchIds.has(asInt(row.pertandingan_id)!) &&
      (row.merah_id === null || survivingPesilatIds.has(asInt(row.merah_id)!)) &&
      (row.biru_id === null || survivingPesilatIds.has(asInt(row.biru_id)!))
    if (!valid) {
      dropped.push({ table: 'kualifikasi', id: row.id, reason: 'cascade from dropped match/pesilat' })
      kualifikasi.splice(i, 1)
    }
  }
  for (let i = eliminasi.length - 1; i >= 0; i--) {
    const row = eliminasi[i]!
    const valid =
      survivingMatchIds.has(asInt(row.pertandingan_id)!) &&
      survivingMatchIds.has(asInt(row.pemenang_a_id)!) &&
      survivingMatchIds.has(asInt(row.pemenang_b_id)!)
    if (!valid) {
      dropped.push({ table: 'eliminasi', id: row.id, reason: 'cascade from dropped feeder match' })
      eliminasi.splice(i, 1)
    }
  }

  /* 3e. Enum / boolean normalisation on the surviving rows. */
  for (const row of tournament) {
    for (const column of ['is_active', 'jadwal_generated', 'jadwal_seni_generated'] as const) {
      const value = asBool01(row[column])
      if (row[column] !== value) normalisations.push({ table: 'tournament', id: row.id, column, from: row[column], to: value })
      row[column] = value
    }
  }

  for (const row of kategoriSeni) {
    const normalised = normaliseSeniJenis(row.jenis, row.nama)
    if (normalised.changed) {
      normalisations.push({ table: 'kategori_seni', id: row.id, column: 'jenis', from: row.jenis, to: normalised.value })
    }
    row.jenis = normalised.value
  }

  for (const row of undian) {
    const type = String(row.type ?? '').trim().toLowerCase()
    if (type !== row.type) normalisations.push({ table: 'undian', id: row.id, column: 'type', from: row.type, to: type })
    row.type = type
    row.draw_count = asInt(row.draw_count, 0)
    // Migration 1624810777842 was not applied to the committed file; the seed
    // has it. Normalise either shape to the same 0/1.
    row.is_locked = asBool01(row.is_locked)
  }

  for (const row of pertandingan) {
    const status = normaliseStatus(row.status)
    if (status.changed) normalisations.push({ table: 'pertandingan', id: row.id, column: 'status', from: row.status, to: status.value })
    row.status = status.value

    const pemenang = normalisePemenang(row.pemenang)
    if (pemenang.changed) normalisations.push({ table: 'pertandingan', id: row.id, column: 'pemenang', from: row.pemenang, to: pemenang.value })
    row.pemenang = pemenang.value

    const alasan = normaliseAlasan(row.alasan_kemenangan)
    if (alasan.changed) {
      normalisations.push({ table: 'pertandingan', id: row.id, column: 'alasan_kemenangan', from: row.alasan_kemenangan, to: alasan.canonical })
    }
    row.alasan_kemenangan = alasan.canonical
    row.alasan_kemenangan_label = alasan.label

    row.skor_merah = asInt(row.skor_merah)
    row.skor_biru = asInt(row.skor_biru)
  }

  for (const row of pertandinganSeni) {
    const status = normaliseStatus(row.status)
    if (status.changed) normalisations.push({ table: 'pertandingan_seni', id: row.id, column: 'status', from: row.status, to: status.value })
    row.status = status.value
    const disk = asBool01(row.diskualifikasi)
    if (row.diskualifikasi !== disk) normalisations.push({ table: 'pertandingan_seni', id: row.id, column: 'diskualifikasi', from: row.diskualifikasi, to: disk })
    row.diskualifikasi = disk
  }

  for (const row of pesertaUndian) {
    row.nomor_undian = asInt(row.nomor_undian)
  }

  return {
    tables: {
      tournament,
      kelas,
      kategori_seni: kategoriSeni,
      kontingen,
      jabatan,
      pesilat,
      pesilat_seni: pesilatSeni,
      anggota_seni: anggotaSeni,
      officials,
      settings,
      undian,
      peserta_undian: pesertaUndian,
      pertandingan,
      kualifikasi,
      eliminasi,
      pertandingan_seni: pertandinganSeni,
    },
    dropped,
    normalisations,
    neutralised,
    legacyRefs,
  }
}

/* ------------------------------------------------------------------------- */
/* JSON blob extraction                                                       */
/* ------------------------------------------------------------------------- */

interface ScoreRows {
  tanding: Row[]
  seni: Row[]
  perMatch: { tanding: Record<string, number>; seni: Record<string, number> }
  upgradedScoringRound: NormalisationEntry[]
  hasilSeri: Row[]
  seniInitialised: NormalisationEntry[]
}

function parseBlob(raw: unknown): Record<string, unknown> | null {
  if (raw === null || raw === undefined) return null
  const text = String(raw)
  if (text.trim() === '') return null
  try {
    const parsed = JSON.parse(text)
    return isObject(parsed) ? parsed : null
  } catch {
    return null
  }
}

function extractScores(tables: SourceTables): ScoreRows {
  const tanding: Row[] = []
  const seni: Row[] = []
  const perMatch = { tanding: {} as Record<string, number>, seni: {} as Record<string, number> }
  const upgradedScoringRound: NormalisationEntry[] = []
  const hasilSeri: Row[] = []
  const seniInitialised: NormalisationEntry[] = []

  for (const match of tables.pertandingan) {
    const matchId = asInt(match.id)!
    const blob = parseBlob(match.data_pertandingan)
    const dewanJuri = blob && isObject(blob.dewanJuri) ? blob.dewanJuri : null
    let count = 0
    if (dewanJuri) {
      for (let juri = 1; juri <= config.scoring.judges; juri++) {
        const juriData = dewanJuri[String(juri)]
        if (!isObject(juriData) || !Array.isArray(juriData.penilaian)) continue
        juriData.penilaian.forEach((entry, posisi) => {
          if (!isObject(entry)) return
          const sudut = String(entry.sudut ?? '').trim().toLowerCase()
          const nilai = asInt(entry.nilai)
          if ((sudut !== 'merah' && sudut !== 'biru') || nilai === null) return
          tanding.push({
            pertandingan_id: matchId,
            juri_no: juri,
            sudut,
            ronde: asInt(entry.ronde, 1),
            indikator:
              Object.prototype.hasOwnProperty.call(entry, 'indikator')
                ? entry.indikator === '-'
                  ? '-'
                  : '+'
                : null,
            nilai,
            // JSON-encoded scalar preserves the number|string union. `undefined`
            // means the key was absent (socket capture quirk) ⇒ NULL ⇒ omitted.
            nilai_string:
              Object.prototype.hasOwnProperty.call(entry, 'nilaiString') && entry.nilaiString !== undefined
                ? JSON.stringify(entry.nilaiString)
                : null,
            posisi,
          })
          count++
        })
      }
    }
    perMatch.tanding[String(matchId)] = count

    const blobRound = blob ? asInt(blob.ronde) : null
    if (blobRound !== null && blobRound >= 1 && blobRound <= 3) {
      if (blobRound !== match.skor_ronde) {
        upgradedScoringRound.push({ table: 'pertandingan', id: matchId, column: 'skor_ronde', from: match.skor_ronde, to: blobRound })
      }
      match.skor_ronde = blobRound
    } else {
      match.skor_ronde = 1
    }

    if (blob && Object.prototype.hasOwnProperty.call(blob, 'hasil_seri')) {
      match.hasil_seri = JSON.stringify(blob.hasil_seri)
      hasilSeri.push({ pertandingan_id: matchId })
    } else {
      match.hasil_seri = null
    }
  }

  for (const match of tables.pertandingan_seni) {
    const matchId = asInt(match.id)!
    const blob = parseBlob(match.data_pertandingan)
    const dewanJuri = blob && isObject(blob.dewanJuri) ? blob.dewanJuri : null
    const initialised = dewanJuri !== null
    const previousInitialised = asBool01(match.is_initialised)
    match.is_initialised = initialised ? 1 : 0
    if (previousInitialised !== match.is_initialised) {
      seniInitialised.push({ table: 'pertandingan_seni', id: matchId, column: 'is_initialised', from: previousInitialised, to: match.is_initialised })
    }

    let count = 0
    if (dewanJuri) {
      for (let juri = 1; juri <= config.scoring.seniJurors; juri++) {
        const juriData = dewanJuri[String(juri)]
        if (!isObject(juriData)) continue
        const push = (kind: string, component: string | null, value: number | null, posisi: number) => {
          if (value === null) return
          seni.push({ pertandingan_seni_id: matchId, juri_no: juri, kind, component, value, posisi })
          count++
        }
        if (Array.isArray(juriData.daftarNilai)) {
          juriData.daftarNilai.forEach((entry, posisi) => {
            if (!isObject(entry)) return
            push('daftar_nilai', entry.nomorJurus === undefined ? null : String(entry.nomorJurus), asInt(entry.jumlahNilai), posisi)
          })
        }
        if (Array.isArray(juriData.pengurangan)) {
          juriData.pengurangan.forEach((entry, posisi) => {
            if (!isObject(entry)) return
            push('pengurangan', entry.nomorJurus === undefined ? null : String(entry.nomorJurus), asInt(entry.nilai), posisi)
          })
        }
        if (Array.isArray(juriData.hukuman)) {
          juriData.hukuman.forEach((entry, posisi) => {
            if (!isObject(entry)) return
            push('hukuman', entry.kategori === undefined ? null : String(entry.kategori), asInt(entry.nilai), posisi)
          })
        }
        if (Object.prototype.hasOwnProperty.call(juriData, 'kemantapan')) {
          push('kemantapan', null, asInt(juriData.kemantapan), 0)
        }
        if (juriData.diskualifikasi === true || asBool01(juriData.diskualifikasi) === 1) {
          push('diskualifikasi', null, 1, 0)
        }
        if (isObject(juriData.nilaiHukuman)) {
          const order = ['keluar-garis', 'senjata-jatuh', 'senjata-tidak-jatuh', 'senjata-diluar-arena', 'senjata-tidak-sesuai', 'w-5', 'w-10']
          for (const [posisi, key] of order.entries()) {
            if (Object.prototype.hasOwnProperty.call(juriData.nilaiHukuman, key)) {
              push('ganda_hukuman', key, asInt(juriData.nilaiHukuman[key]), posisi)
            }
          }
        }
        for (const [key, component] of [
          ['nilaiSerangBela', 'serang_bela'],
          ['nilaiKemantapan', 'kemantapan'],
          ['nilaiPenghayatan', 'penghayatan'],
        ] as const) {
          if (Object.prototype.hasOwnProperty.call(juriData, key)) {
            push('ganda_nilai', component, asInt(juriData[key]), 0)
          }
        }
      }
    }
    perMatch.seni[String(matchId)] = count

    // Published score: scalar column + the full legacy subtree.
    let scalar = asInt(match.skor_akhir)
    let detail: string | null = null
    if (blob && isObject(blob.skor_akhir)) {
      detail = JSON.stringify(blob.skor_akhir)
      scalar = asInt(blob.skor_akhir.totalNilai, scalar)
    } else if (blob && (typeof blob.skor_akhir === 'number' || typeof blob.skor_akhir === 'string')) {
      scalar = asInt(blob.skor_akhir, scalar)
    }
    match.skor_akhir = scalar
    match.skor_akhir_detail = detail
  }

  return { tanding, seni, perMatch, upgradedScoringRound, hasilSeri, seniInitialised }
}

/* ------------------------------------------------------------------------- */
/* Import                                                                     */
/* ------------------------------------------------------------------------- */

export interface ImportResult {
  report: Record<string, unknown>
  reportPath: string
  fkViolations: Row[]
}

export function importDatabase(options: Options): ImportResult {
  const sourceFile = resolve(options.from)
  const targetFile = resolve(options.out)
  if (!existsSync(sourceFile)) throw new Error(`source DB not found: ${sourceFile}`)
  if (sourceFile === targetFile) throw new Error('--from and --out must differ')

  const source = readSource(sourceFile)
  const sourceCounts = Object.fromEntries(Object.entries(source).map(([table, rows]) => [table, rows.length]))

  const cleaned = cleanSeed(source)
  const scores = extractScores(cleaned.tables)
  const tables = cleaned.tables

  /* Recreate the target from scratch so repeated imports are deterministic. */
  for (const suffix of ['', '-wal', '-shm']) rmSync(targetFile + suffix, { force: true })
  mkdirSync(dirname(targetFile), { recursive: true })
  const handle = openDatabase(targetFile)
  const client = handle.client
  try {
    runMigrations(handle.db)

    // Derived bracket columns (no extra dependency on the legacy child tables).
    const kualifikasiByMatch = new Map(tables.kualifikasi.map((row) => [asInt(row.pertandingan_id)!, row]))
    const eliminasiByMatch = new Map(tables.eliminasi.map((row) => [asInt(row.pertandingan_id)!, row]))
    const undianTanding = tables.undian.filter((row) => row.type === 'tanding')
    const findUndian = (match: Row): number | null => {
      const found = undianTanding.find(
        (u) => asInt(u.tournament_id) === asInt(match.tournament_id) && asInt(u.kelas_id) === asInt(match.kelas_id),
      )
      return found ? asInt(found.id) : null
    }

    const matchRows: Row[] = tables.pertandingan.map((row) => {
      const kual = kualifikasiByMatch.get(asInt(row.id)!)
      const elim = eliminasiByMatch.get(asInt(row.id)!)
      const partai = row.nomor_partai === null || row.nomor_partai === undefined ? null : String(row.nomor_partai)
      return {
        id: asInt(row.id),
        created_at: row.created_at ?? null,
        updated_at: row.updated_at ?? null,
        tanggal_pertandingan: row.tanggal_pertandingan ?? null,
        skor_merah: row.skor_merah,
        skor_biru: row.skor_biru,
        pemenang: row.pemenang,
        alasan_kemenangan: row.alasan_kemenangan,
        alasan_kemenangan_label: row.alasan_kemenangan_label ?? null,
        status: row.status,
        tournament_id: asInt(row.tournament_id),
        kelas_id: asInt(row.kelas_id),
        ronde: asInt(row.ronde, 1),
        skor_ronde: asInt(row.skor_ronde, 1),
        jenis: row.jenis,
        nomor_gelanggang: asInt(row.nomor_gelanggang),
        nomor_partai: partai,
        undian_id: findUndian(row),
        slot: partai !== null && /^\d+$/.test(partai) ? Number(partai) : null,
        feeder_a_id: null,
        feeder_b_id: null,
        peserta_merah_id: kual ? asInt(kual.merah_id) : null,
        peserta_biru_id: kual ? asInt(kual.biru_id) : null,
        hasil_seri: row.hasil_seri ?? null,
        data_pertandingan: row.data_pertandingan ?? null,
      }
    })

    handle.db.transaction(() => {
      insertRows(client, 'tournament', [
        'id', 'created_at', 'updated_at', 'nama', 'tempat', 'waktu', 'is_active', 'logo_1', 'logo_2',
        'jadwal_generated', 'jumlah_gelanggang', 'jadwal_seni_generated', 'jumlah_pool',
      ], tables.tournament)

      insertRows(client, 'kelas', ['id', 'created_at', 'updated_at', 'nama', 'tournament_id'], tables.kelas)
      insertRows(client, 'kategori_seni', ['id', 'created_at', 'updated_at', 'nama', 'tournament_id', 'jenis'], tables.kategori_seni)
      insertRows(client, 'kontingen', ['id', 'created_at', 'updated_at', 'nama', 'tournament_id'], tables.kontingen)
      insertRows(client, 'jabatan', ['id', 'created_at', 'updated_at', 'nama', 'tournament_id'], tables.jabatan)
      insertRows(client, 'pesilat', ['id', 'created_at', 'updated_at', 'nama', 'kontingen_id', 'kelas_id', 'tournament_id'], tables.pesilat)
      insertRows(client, 'pesilat_seni', ['id', 'created_at', 'updated_at', 'kategori_seni_id', 'kontingen_id', 'tournament_id', 'nama'], tables.pesilat_seni)
      insertRows(client, 'anggota_seni', ['id', 'created_at', 'updated_at', 'nama', 'pesilat_seni_id', 'urutan'], tables.anggota_seni.map((row) => ({
        id: row.id,
        created_at: row.created_at ?? null,
        updated_at: row.updated_at ?? null,
        nama: row.nama,
        pesilat_seni_id: asInt(row.pesilat_seni_id),
        urutan: asInt(row.urutan, 1),
      })))
      insertRows(client, 'officials', ['id', 'created_at', 'updated_at', 'nama', 'kontingen_id', 'jabatan_id', 'tournament_id'], tables.officials)
      insertRows(client, 'settings', ['id', 'created_at', 'updated_at', 'setting_type', 'setting_value'], tables.settings)
      insertRows(client, 'undian', ['id', 'created_at', 'updated_at', 'type', 'tournament_id', 'kelas_id', 'kategori_seni_id', 'draw_count', 'is_locked'], tables.undian.map((row) => ({
        id: row.id,
        created_at: row.created_at ?? null,
        updated_at: row.updated_at ?? null,
        type: row.type,
        tournament_id: asInt(row.tournament_id),
        kelas_id: asInt(row.kelas_id),
        kategori_seni_id: asInt(row.kategori_seni_id),
        draw_count: asInt(row.draw_count, 0),
        is_locked: asBool01(row.is_locked),
      })))
      insertRows(client, 'peserta_undian', ['id', 'created_at', 'updated_at', 'undian_id', 'pesilat_id', 'pesilat_seni_id', 'nomor_undian'], tables.peserta_undian.map((row) => ({
        id: row.id,
        created_at: row.created_at ?? null,
        updated_at: row.updated_at ?? null,
        undian_id: asInt(row.undian_id),
        pesilat_id: asInt(row.pesilat_id),
        pesilat_seni_id: asInt(row.pesilat_seni_id),
        nomor_undian: asInt(row.nomor_undian, 0),
      })))

      insertRows(client, 'pertandingan', [
        'id', 'created_at', 'updated_at', 'tanggal_pertandingan', 'skor_merah', 'skor_biru', 'pemenang',
        'alasan_kemenangan', 'alasan_kemenangan_label', 'status', 'tournament_id', 'kelas_id', 'ronde',
        'skor_ronde', 'jenis', 'nomor_gelanggang', 'nomor_partai', 'undian_id', 'slot', 'feeder_a_id',
        'feeder_b_id', 'peserta_merah_id', 'peserta_biru_id', 'hasil_seri', 'data_pertandingan',
      ], matchRows)

      insertRows(client, 'kualifikasi', ['id', 'created_at', 'updated_at', 'merah_id', 'biru_id', 'pertandingan_id'], tables.kualifikasi)
      insertRows(client, 'eliminasi', ['id', 'created_at', 'updated_at', 'pertandingan_id', 'pemenang_a_id', 'pemenang_b_id'], tables.eliminasi)

      // Self-FK bracket links can only be set once every match exists.
      const feederStmt = client.prepare('UPDATE pertandingan SET feeder_a_id = ?, feeder_b_id = ? WHERE id = ?')
      for (const row of tables.eliminasi) {
        feederStmt.run(asInt(row.pemenang_a_id), asInt(row.pemenang_b_id), asInt(row.pertandingan_id))
      }

      insertRows(client, 'pertandingan_seni', [
        'id', 'created_at', 'updated_at', 'tanggal_pertandingan', 'skor_akhir', 'skor_akhir_detail',
        'diskualifikasi', 'status', 'tournament_id', 'kategori_id', 'nomor_pool', 'peserta_undian_id',
        'nomor_penampil', 'pesilat_seni_id', 'is_initialised', 'data_pertandingan',
      ], tables.pertandingan_seni.map((row) => ({
        id: row.id,
        created_at: row.created_at ?? null,
        updated_at: row.updated_at ?? null,
        tanggal_pertandingan: row.tanggal_pertandingan ?? null,
        skor_akhir: row.skor_akhir,
        skor_akhir_detail: row.skor_akhir_detail ?? null,
        diskualifikasi: asBool01(row.diskualifikasi),
        status: row.status,
        tournament_id: asInt(row.tournament_id),
        kategori_id: asInt(row.kategori_id),
        nomor_pool: asInt(row.nomor_pool),
        peserta_undian_id: asInt(row.peserta_undian_id),
        nomor_penampil: row.nomor_penampil === null || row.nomor_penampil === undefined ? null : String(row.nomor_penampil),
        pesilat_seni_id: asInt(row.pesilat_seni_id),
        is_initialised: asBool01(row.is_initialised),
        data_pertandingan: row.data_pertandingan ?? null,
      })))

      insertRows(client, 'tanding_penilaian', ['pertandingan_id', 'juri_no', 'sudut', 'ronde', 'indikator', 'nilai', 'nilai_string', 'posisi'], scores.tanding)
      insertRows(client, 'seni_penilaian', ['pertandingan_seni_id', 'juri_no', 'kind', 'component', 'value', 'posisi'], scores.seni)
      insertRows(client, 'legacy_ref', ['entity', 'row_id', 'field', 'value'], cleaned.legacyRefs)
    })

    /* ------------------------------------------------------------------- */
    /* Verification + report                                                */
    /* ------------------------------------------------------------------- */

    const outCounts: Record<string, number> = {}
    for (const table of [
      'tournament', 'kelas', 'kategori_seni', 'kontingen', 'jabatan', 'pesilat', 'pesilat_seni',
      'anggota_seni', 'officials', 'settings', 'undian', 'peserta_undian', 'pertandingan',
      'kualifikasi', 'eliminasi', 'pertandingan_seni', 'tanding_penilaian', 'seni_penilaian', 'legacy_ref',
    ]) {
      outCounts[table] = client.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()?.n ?? 0
    }

    const fkViolations = client.query('PRAGMA foreign_key_check').all() as Row[]
    const integrity = (client.query('PRAGMA integrity_check').get() as { integrity_check?: string } | null)?.integrity_check ?? 'unknown'

    const normalisations = [...cleaned.normalisations, ...scores.upgradedScoringRound, ...scores.seniInitialised]
    const deltas = Object.entries(outCounts)
      .filter(([table]) => table in sourceCounts && sourceCounts[table] !== outCounts[table])
      .map(([table, out]) => ({
        table,
        in: sourceCounts[table],
        out,
        delta: out - (sourceCounts[table] ?? 0),
        reason: cleaned.dropped.filter((row) => row.table === table).map((row) => `dropped #${String(row.id)}: ${row.reason}`),
      }))
    const report = {
      generated_at: nowStamp(),
      generator: 'src/db/import.ts',
      source: { file: sourceFile, file_name: basename(sourceFile), counts: sourceCounts },
      target: { file: targetFile, file_name: basename(targetFile), counts: outCounts },
      dropped: cleaned.dropped,
      dropped_count: cleaned.dropped.length,
      parity: {
        against: 'fixtures/legacy/db/meta.json (pre-cleanup counts)',
        note:
          'Untouched tables equal meta.json exactly. The deltas below are the deliberate cleanups from audit 02 §9; ' +
          '`tanding_penilaian`/`seni_penilaian` are derived from the legacy JSON blobs and do not exist in meta.json.',
        deltas,
      },
      neutralised: cleaned.neutralised,
      normalisations,
      normalisation_count: normalisations.length,
      legacy_refs: cleaned.legacyRefs,
      scores: {
        total: scores.tanding.length + scores.seni.length,
        tanding_penilaian: scores.tanding.length,
        seni_penilaian: scores.seni.length,
        per_match: scores.perMatch,
        matches_with_hasil_seri: scores.hasilSeri.map((row) => row.pertandingan_id),
      },
      checks: {
        foreign_key_violations: fkViolations,
        integrity_check: integrity,
      },
      notes: [
        'Legacy ids are preserved verbatim (gaps included) so stored JSON snapshots and exports still resolve.',
        'settings.TEMPLATE_BAGAN / TEMPLATE_TANDING are copied byte-for-byte.',
        '`pertandingan.data_pertandingan` / `pertandingan_seni.data_pertandingan` are kept as inert forensic caches; the app rebuilds payloads from normalised rows (src/domain/payloads).',
        'Captured service fixtures for tanding match 13 were taken AFTER the socket capture scenarios mutated the throwaway DB (kontrol-ronde → scoring round 2, input-skor → 5th judge entry). Payload tests replay that deterministic state.',
        '`kontingen#5` keeps tournament_id NULL because tournament 3 was hard-deleted; legacy_ref preserves the `3` embedded in captured payloads.',
        'Bracket `pertandingan.ronde` is CHECKed as >= 1 (up to 5 rounds for 19 participants), not 1..3 as the audit DDL sketch suggested — that range belongs to the scoring round (`skor_ronde`).',
        'seni matches whose legacy blob was NULL/""/{} are imported with is_initialised=0 and no dewanJuri rows — exact legacy payload shape for such rows omits dewanJuri/skor_akhir/diskualifikasi/id.',
      ],
    }

    mkdirSync(dirname(options.report), { recursive: true })
    writeFileSync(options.report, JSON.stringify(report, null, 2) + '\n')

    if (fkViolations.length > 0) {
      const error = new Error(`foreign_key_check failed with ${fkViolations.length} violation(s)`)
      ;(error as Error & { report?: unknown }).report = report
      throw error
    }
    if (integrity !== 'ok') {
      throw new Error(`integrity_check failed: ${integrity}`)
    }

    return { report, reportPath: options.report, fkViolations }
  } finally {
    client.close()
  }
}

/* ------------------------------------------------------------------------- */
/* Summary + CLI                                                              */
/* ------------------------------------------------------------------------- */

function printSummary(result: ImportResult): void {
  const report = result.report as {
    source: { file: string; counts: Record<string, number> }
    target: { file: string; counts: Record<string, number> }
    dropped: DroppedRow[]
    neutralised: NormalisationEntry[]
    normalisations: NormalisationEntry[]
    scores: { total: number; tanding_penilaian: number; seni_penilaian: number }
    checks: { integrity_check: string }
  }
  const changedTables = Object.keys(report.target.counts).filter(
    (table) => table in report.source.counts && report.source.counts[table] !== report.target.counts[table],
  )
  console.log(`[db:import] ${report.source.file} → ${report.target.file}`)
  console.log(
    `[db:import] rows: ${Object.values(report.target.counts).reduce((a, b) => a + b, 0)} across ${Object.keys(report.target.counts).length} tables; ` +
      `scores: ${report.scores.tanding_penilaian} tanding + ${report.scores.seni_penilaian} seni`,
  )
  console.log(
    `[db:import] cleanup: ${report.dropped.length} dropped, ${report.neutralised.length} neutralised, ${report.normalisations.length} normalisation(s)`,
  )
  if (changedTables.length > 0) {
    console.log(
      `[db:import] row-count deltas: ${changedTables
        .map((table) => `${table} ${report.source.counts[table] ?? 0}→${report.target.counts[table]}`)
        .join(', ')}`,
    )
  }
  console.log(`[db:import] checks: foreign_key_check empty, integrity_check=${report.checks.integrity_check}`)
  console.log(`[db:import] report: ${result.reportPath}`)
}

export function main(): void {
  const options = parseArgs(process.argv.slice(2))
  const result = importDatabase(options)
  printSummary(result)
}

if (import.meta.main) {
  try {
    main()
  } catch (error) {
    console.error('[db:import] failed:', error)
    process.exit(1)
  }
}
