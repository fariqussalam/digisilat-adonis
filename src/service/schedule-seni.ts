import { and, asc, eq } from 'drizzle-orm'
import { db as appDb, type Db } from '../db/client'
import {
  createPertandinganSeni,
  findKategoriSeni,
  findPertandinganSeni,
  findPesilatSeni,
  findTournament,
  listKategoriSeni,
  listPertandinganSeni,
  listPesertaUndian,
  listUndian,
  pertandinganStatus,
  updatePertandinganSeni,
  updateTournament,
} from '../db/repos'
import { pertandinganSeni, type KategoriSeni, type Kontingen, type PertandinganSeni, type PesilatSeni, type Tournament } from '../db/schema'
import { getTipeSeni, initialiseSeniMatch, type TipeSeni } from './seni'
import { ApiError } from '../http/errors'
import {
  jadwalSeniScreenSchema,
  seniJadwalScreenSchema,
  type JadwalSeniScreen,
  type SeniJadwalScreen,
  type SeniMatchBody,
  type SeniSettingsBody,
} from '../../shared/jadwal'
import { scheduleTournament, type ScheduleGenerateResult } from './schedule-tanding'
import { validationError } from '../http/errors'

interface SeniHalamanEntry {
  name: 'DEWAN' | 'DISPLAY' | 'JURI' | 'TIMER'
  label: string
}

export const SENI_HALAMAN_LIST: readonly SeniHalamanEntry[] = [
  { name: 'DEWAN', label: 'Dewan Pertandingan' },
  { name: 'DISPLAY', label: 'Display Pertandingan' },
  { name: 'JURI', label: 'Juri Pertandingan' },
  { name: 'TIMER', label: 'Timer Pertandingan' },
] as const

export const SENI_HALAMAN_NAMES: ReadonlySet<string> = new Set(SENI_HALAMAN_LIST.map((entry) => entry.name.toLowerCase()))

export interface SeniScheduleRow extends Omit<PertandinganSeni, 'status'> {
  status: { name: string; value: string }
  kategori: KategoriSeni | null
  pesilat: PesilatSeni | null
  kontingen: Kontingen | null
}

interface SeniScheduleFilter {
  kategori?: unknown
  nomorPool?: unknown
}

type PoolFilter = { mode: 'all' | 'not_null' | 'eq'; pool: number }

function scalar(value: unknown): unknown {
  if (Array.isArray(value)) return value[0] ?? null
  return value
}

function kategoriFilter(value: unknown): number | null | 'invalid' {
  const raw = scalar(value)
  if (raw === null || raw === undefined) return null
  const text = String(raw).trim()
  if (text === '' || text === 'all') return null
  const id = Number(text)
  return Number.isInteger(id) ? id : 'invalid'
}

function poolFilter(value: unknown): PoolFilter {
  const raw = scalar(value)
  if (raw === null || raw === undefined) return { mode: 'all', pool: 0 }
  const text = String(raw)
  if (text === '') return { mode: 'all', pool: 0 }
  if (text === 'not_null') return { mode: 'not_null', pool: 0 }
  const pool = Number(text)
  return { mode: 'eq', pool: Number.isInteger(pool) ? pool : Number.NaN }
}

function matchesPool(row: { nomor_pool: number | null }, filter: PoolFilter): boolean {
  if (filter.mode === 'all') return true
  if (filter.mode === 'not_null') return row.nomor_pool !== null
  return row.nomor_pool === filter.pool
}

function getSeniScheduleRows(
  tournamentId: number,
  filter: SeniScheduleFilter = {},
  database: Db = appDb(),
): SeniScheduleRow[] {
  const kategori = kategoriFilter(filter.kategori)
  if (kategori === 'invalid') return []

  const pool = poolFilter(filter.nomorPool)
  const pushDownPool = pool.mode === 'eq' && Number.isInteger(pool.pool)
  const rows = database.query.pertandinganSeni
    .findMany({
      where: and(
        eq(pertandinganSeni.tournament_id, tournamentId),
        kategori === null ? undefined : eq(pertandinganSeni.kategori_id, kategori),
        pushDownPool ? eq(pertandinganSeni.nomor_pool, pool.pool) : undefined,
      ),
      orderBy: asc(pertandinganSeni.id),
      with: { kategori: true, pesilat: { with: { kontingen: true } } },
    })
    .sync()
    .map(({ pesilat: withKontingen, ...row }) => {
      const { kontingen = null, ...pesilat } = withKontingen ?? {}
      return { ...row, status: pertandinganStatus(row.status), pesilat: withKontingen ? (pesilat as PesilatSeni) : null, kontingen }
    })

  return pool.mode === 'all' ? rows : rows.filter((row) => matchesPool(row, pool))
}

type GenerateJadwalSeniStatus = 'generated' | 'already-generated' | 'error'

interface GenerateJadwalSeniResult {
  status: GenerateJadwalSeniStatus
  inserted: number
  error?: unknown
}

function generateJadwalSeni(
  tournamentId: number,
  database: Db = appDb(),
): GenerateJadwalSeniResult {
  const tournament = findTournament(tournamentId, database)
  if (!tournament) return { status: 'error', inserted: 0 }
  if (tournament.jadwal_seni_generated) return { status: 'already-generated', inserted: 0 }

  let inserted = 0
  try {
    database.transaction((tx) => {
      const txDb = tx as unknown as Db
      const existingSlots = new Set(
        listPertandinganSeni({ tournamentId }, txDb).map((row) => `${row.kategori_id}:${row.pesilat_seni_id}`),
      )

      for (const undian of listUndian(tournamentId, 'seni', txDb)) {
        if (undian.kategori_seni_id === null) throw new Error(`undian ${undian.id} has no kategori_seni_id`)
        const kategori = findKategoriSeni(undian.kategori_seni_id, txDb)
        if (!kategori) throw new Error(`kategori_seni ${undian.kategori_seni_id} not found`)

        for (const pesertaUndian of listPesertaUndian(undian.id, txDb)) {
          const pesilatSeniId = pesertaUndian.pesilat_seni_id
          // A stale draw row (participant deleted after the draw) would be a FK
          // violation in the clean schema; skip it instead of aborting.
          if (pesilatSeniId === null || !findPesilatSeni(pesilatSeniId, txDb)) continue

          const slot = `${kategori.id}:${pesilatSeniId}`
          if (existingSlots.has(slot)) continue
          existingSlots.add(slot)

          createPertandinganSeni(
            {
              tournament_id: tournamentId,
              kategori_id: kategori.id,
              peserta_undian_id: pesertaUndian.id,
              pesilat_seni_id: pesilatSeniId,
              nomor_penampil: String(pesertaUndian.nomor_undian),
            },
            txDb,
          )
          inserted++
        }
      }

      updateTournament(tournamentId, { jadwal_seni_generated: 1 }, txDb)
    })
  } catch (error) {
    return { status: 'error', inserted: 0, error }
  }

  return { status: 'generated', inserted }
}

interface JadwalSeniLocals {
  kategoriList: KategoriSeni[]
  pertandinganList: SeniScheduleRow[]
  kategori: string | number | null | undefined
  poolMap: Record<number, SeniScheduleRow[]>
}

function buildJadwalSeniLocals(
  tournamentId: number,
  kategoriParam: unknown,
  database: Db = appDb(),
): JadwalSeniLocals {
  const tournament = findTournament(tournamentId, database)
  const kategoriList = listKategoriSeni(tournamentId, database)
  const pertandinganList = getSeniScheduleRows(tournamentId, { kategori: kategoriParam }, database)

  const rawKategori = scalar(kategoriParam)
  const kategori =
    rawKategori === undefined ? undefined : rawKategori === null ? null : (rawKategori as string | number)

  const jumlahPool = Number(tournament?.jumlah_pool ?? 0)
  const poolMap: Record<number, SeniScheduleRow[]> = {}
  if (Number.isFinite(jumlahPool) && jumlahPool > 0) {
    for (let pool = 1; pool <= jumlahPool; pool++) {
      poolMap[pool] = pertandinganList.filter((row) => row.nomor_pool === pool)
    }
  }

  return { kategoriList, pertandinganList, kategori, poolMap }
}

interface SeniPoolData {
  pertandinganList: SeniScheduleRow[]
  pertandinganAktif: SeniScheduleRow | null
}

export function getSeniPoolData(
  nomorPool: number | string,
  tournamentId: number,
  database: Db = appDb(),
): SeniPoolData {
  const pool = Number(scalar(nomorPool))
  const pertandinganList = Number.isInteger(pool)
    ? getSeniScheduleRows(tournamentId, { nomorPool: pool }, database)
    : []
  const pertandinganAktif = pertandinganList.find((row) => row.status.name === 'BERJALAN') ?? null
  return { pertandinganList, pertandinganAktif }
}

interface SeniPageData {
  pertandingan: SeniScheduleRow
  tipe: TipeSeni
}

export function getSeniPageData(
  nomorPool: number | string,
  tournamentId: number,
  database: Db = appDb(),
): SeniPageData | null {
  const { pertandinganList } = getSeniPoolData(nomorPool, tournamentId, database)

  const running = pertandinganList.find((row) => row.status.name === 'BERJALAN')
  if (running) return { pertandingan: running, tipe: getTipeSeni(running.kategori) }

  const published = pertandinganList
    .filter((row) => row.status.name === 'SELESAI')
    .sort((a, b) => {
      const left = a.tanggal_pertandingan ?? ''
      const right = b.tanggal_pertandingan ?? ''
      if (left !== right) return left < right ? 1 : -1
      return b.id - a.id
    })[0]
  if (!published) return null

  return { pertandingan: published, tipe: getTipeSeni(published.kategori) }
}

function updatePool(tournamentId: number, jumlahPool: unknown, database: Db = appDb()): boolean {
  const raw = scalar(jumlahPool)
  if (raw === null || raw === undefined) return false
  const text = String(raw).trim()
  if (text === '') return false
  const parsed = Number(text)
  if (!Number.isInteger(parsed) || parsed < 1) return false
  updateTournament(tournamentId, { jumlah_pool: parsed }, database)
  return true
}

interface UpdatePartaiSeniInput {
  id?: unknown
  nomor_pool?: unknown
  nomor_penampil?: unknown
}

function updatePartaiSeni(input: UpdatePartaiSeniInput, database: Db = appDb()): boolean {
  const id = Number(scalar(input.id))
  if (!Number.isInteger(id)) return false
  const match = findPertandinganSeni(id, database)
  if (!match) return false

  const patch: { nomor_pool?: number | null; nomor_penampil?: string | null } = {}

  if (Object.prototype.hasOwnProperty.call(input, 'nomor_pool')) {
    const raw = scalar(input.nomor_pool)
    if (raw === null || raw === undefined || String(raw).trim() === '') {
      patch.nomor_pool = null
    } else {
      const pool = Number(raw)
      patch.nomor_pool = Number.isInteger(pool) ? pool : null
    }
  }

  if (Object.prototype.hasOwnProperty.call(input, 'nomor_penampil')) {
    const raw = scalar(input.nomor_penampil)
    patch.nomor_penampil = raw === null || raw === undefined || String(raw) === '' ? null : String(raw)
  }

  if (Object.keys(patch).length === 0) return false
  updatePertandinganSeni(id, { ...patch, version: match.version + 1 }, database)
  return true
}

function resetPool(tournamentId: number, database: Db = appDb()): void {
  database.transaction((tx) => {
    const txDb = tx as unknown as Db
    for (const row of listPertandinganSeni({ tournamentId }, txDb)) {
      if (row.nomor_pool !== null) updatePertandinganSeni(row.id, { nomor_pool: null }, txDb)
    }
    updateTournament(tournamentId, { jumlah_pool: 0 }, txDb)
  })
}

function resetNomorPenampil(tournamentId: number, database: Db = appDb()): void {
  database.transaction((tx) => {
    const txDb = tx as unknown as Db
    for (const row of listPertandinganSeni({ tournamentId }, txDb)) {
      if (row.nomor_penampil !== null) updatePertandinganSeni(row.id, { nomor_penampil: null }, txDb)
    }
  })
}

interface MulaiPertandinganSeniInput {
  id: number
  nomor_pool?: unknown
  status?: unknown
}

export function mulaiPertandinganSeni(
  input: MulaiPertandinganSeniInput,
  tournamentId: number,
  database: Db = appDb(),
): boolean {
  const match = findPertandinganSeni(input.id, database)
  if (!match || match.tournament_id !== tournamentId) return false

  const rawStatus = scalar(input.status)
  const requestedStatus = typeof rawStatus === 'string' && rawStatus.trim() !== '' ? rawStatus : null
  const rawPool = scalar(input.nomor_pool)
  const requestedPool =
    rawPool === null || rawPool === undefined || String(rawPool).trim() === '' ? null : Number(rawPool)
  const poolNumber = requestedPool === null ? match.nomor_pool : requestedPool

  database.transaction((tx) => {
    const txDb = tx as unknown as Db
    if (requestedStatus === null) {
      const rows = listPertandinganSeni({ tournamentId }, txDb)
      for (const row of rows) {
        const samePool = poolNumber === null ? row.nomor_pool === null : row.nomor_pool === poolNumber
        if (samePool && row.status === 'BERJALAN') {
          updatePertandinganSeni(row.id, { status: 'BELUM_DIMULAI' }, txDb)
        }
      }
      updatePertandinganSeni(input.id, { status: 'BERJALAN' }, txDb)
    } else if (isKnownStatus(requestedStatus)) {
      updatePertandinganSeni(input.id, { status: requestedStatus }, txDb)
    }
  })

  const fresh = findPertandinganSeni(input.id, database)
  if (fresh && !fresh.is_initialised) initialiseSeniMatch(input.id, database)
  return true
}

function isKnownStatus(value: string): value is 'BELUM_DIMULAI' | 'BERJALAN' | 'SELESAI' {
  return value === 'BELUM_DIMULAI' || value === 'BERJALAN' || value === 'SELESAI'
}

interface SeniPrintRow {
  id: number
  kategori: string
  kontingen: string
  nomor_penampil: string | null
  pesilat: string
  kategori_id: number
  nomor_pool?: number
}

function mapSeniPrintRow(row: SeniScheduleRow): SeniPrintRow {
  return {
    id: row.id,
    kategori: row.kategori?.nama ?? '',
    kontingen: row.kontingen?.nama ?? '',
    nomor_penampil: row.nomor_penampil,
    pesilat: row.pesilat?.nama ?? '',
    kategori_id: row.kategori?.id ?? row.kategori_id,
    ...(row.nomor_pool === null ? {} : { nomor_pool: row.nomor_pool }),
  }
}

function comparePrintString(left: string | null, right: string | null): number {
  const a = left === null ? '' : String(left)
  const b = right === null ? '' : String(right)
  if (a === b) return 0
  return a < b ? -1 : 1
}

function sortSeniPrintRows(rows: readonly SeniPrintRow[], includePool = false): SeniPrintRow[] {
  return [...rows].sort((a, b) => {
    if (a.kategori_id !== b.kategori_id) return a.kategori_id - b.kategori_id
    if (includePool) {
      const left = a.nomor_pool ?? 0
      const right = b.nomor_pool ?? 0
      if (left !== right) return left - right
    }
    const performed = comparePrintString(a.nomor_penampil, b.nomor_penampil)
    if (performed !== 0) return performed
    return a.id - b.id
  })
}

interface BuildSeniPrintOptions {
  kategori?: unknown
  nomorPool?: unknown
  includePool?: boolean
}

export function buildSeniPrintList(
  tournamentId: number,
  options: BuildSeniPrintOptions = {},
  database: Db = appDb(),
): SeniPrintRow[] {
  const rows = getSeniScheduleRows(
    tournamentId,
    { kategori: options.kategori, nomorPool: options.nomorPool },
    database,
  ).map(mapSeniPrintRow)
  return sortSeniPrintRows(rows, options.includePool ?? false)
}

function projectSeniRow(row: SeniScheduleRow) {
  return {
    id: row.id,
    version: row.version,
    nomor_pool: row.nomor_pool,
    nomor_penampil: row.nomor_penampil,
    status: row.status,
    skor_akhir: row.skor_akhir,
    kategori: row.kategori
      ? { id: row.kategori.id, nama: row.kategori.nama, jenis: row.kategori.jenis }
      : null,
    pesilat: row.pesilat ? { id: row.pesilat.id, nama: row.pesilat.nama } : null,
    kontingen: row.kontingen ? { id: row.kontingen.id, nama: row.kontingen.nama } : null,
  }
}

export function loadJadwalSeniScreen(
  database: Db,
  tournament: Tournament,
  kategori: string | null,
): JadwalSeniScreen {
  const locals = buildJadwalSeniLocals(tournament.id, kategori ?? undefined, database)

  return jadwalSeniScreenSchema.parse({
    tournament: scheduleTournament(tournament),
    kategoriList: locals.kategoriList.map((row) => ({
      id: row.id,
      nama: row.nama,
      jenis: row.jenis,
    })),
    pertandinganList: locals.pertandinganList.map(projectSeniRow),
    kategori:
      locals.kategori === null || locals.kategori === undefined ? null : String(locals.kategori),
    poolMap: Object.fromEntries(
      Object.entries(locals.poolMap).map(([nomor, rows]) => [nomor, rows.map(projectSeniRow)]),
    ),
  })
}

export function loadSeniJadwalScreen(
  database: Db,
  tournament: Tournament,
  nomorPool: string | null,
): SeniJadwalScreen {
  const pertandinganList = buildSeniPrintList(tournament.id, { nomorPool }, database)

  return seniJadwalScreenSchema.parse({
    nomor_pool: nomorPool,
    pertandinganList: pertandinganList.map((row) => ({
      id: row.id,
      kategori: row.kategori,
      pesilat: row.pesilat,
      kontingen: row.kontingen,
      nomor_penampil: row.nomor_penampil,
    })),
  })
}

export function generateSeniSchedule(database: Db, tournament: Tournament): ScheduleGenerateResult {
  const result = generateJadwalSeni(tournament.id, database)
  if (result.status === 'already-generated') {
    return { generated: false, reason: 'already-generated', matches: 0 }
  }
  if (result.status === 'error') {
    console.error('[schedules] seni generation failed:', result.error)
    throw new ApiError('INTERNAL', 'Gagal membuat jadwal seni.')
  }
  return { generated: true, reason: null, matches: result.inserted }
}

export function updateSeniSettings(database: Db, tournament: Tournament, body: SeniSettingsBody): void {
  if (!updatePool(tournament.id, body.jumlah_pool, database)) {
    throw validationError('jumlah_pool', 'Jumlah pool minimal 1.')
  }
}

export function updateSeniMatch(
  database: Db,
  tournament: Tournament,
  id: number,
  body: SeniMatchBody,
): void {
  const match = findPertandinganSeni(id, database)
  if (!match || match.tournament_id !== tournament.id) {
    throw new ApiError('NOT_FOUND', 'Pertandingan seni tidak ditemukan.')
  }
  if (body.version !== undefined && body.version !== match.version) {
    throw new ApiError('CONFLICT', 'Jadwal telah berubah. Muat ulang data sebelum menyimpan.')
  }

  const patch: { id: number; nomor_pool?: number | null; nomor_penampil?: string | null } = {
    id,
  }
  if (body.nomor_pool !== undefined) patch.nomor_pool = body.nomor_pool
  if (body.nomor_penampil !== undefined) patch.nomor_penampil = body.nomor_penampil

  if (!updatePartaiSeni(patch, database)) {
    throw new ApiError('NOT_FOUND', 'Pertandingan seni tidak ditemukan.')
  }
}

export function resetSeniPools(database: Db, tournament: Tournament): void {
  resetPool(tournament.id, database)
}

export function resetSeniPerformerNumbers(database: Db, tournament: Tournament): void {
  resetNomorPenampil(tournament.id, database)
}
