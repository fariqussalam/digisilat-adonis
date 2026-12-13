import { eq } from 'drizzle-orm'
import { db as appDb, type Db } from '../db/client'
import {
  findPertandingan,
  listKelas,
  listTandingPenilaian,
  pertandinganStatus,
  updatePertandingan,
  updateTournament,
} from '../db/repos'
import {
  pertandingan as pertandinganTable,
  type Kelas,
  type Pertandingan,
  type Tournament,
} from '../db/schema'
import { pesilatSnapshot, type PesilatSnapshot } from '../db/snapshots'
import { buildDewanJuri } from './tanding-payload'
import {
  bracketResolver,
  collectBracketUndians,
  generateJadwalForTournament,
  loadMatches,
  type MatchRow,
  type PesertaRoot,
} from './bracket'
import { ApiError, validationError } from '../http/errors'
import {
  jadwalTandingScreenSchema,
  type JadwalTandingScreen,
  type ScheduleTournament,
  type TandingMatchBody,
  type TandingPeserta,
  type TandingSettingsBody,
} from '../../shared/jadwal'

export { pertandinganStatus }

export type PerMatchPeserta = PesilatSnapshot | { isBye: true } | null

export interface PertandinganListItem {
  id: number
  version: number
  created_at: string | null
  updated_at: string | null
  tanggal_pertandingan: string | null
  skor_merah: number | null
  skor_biru: number | null
  pemenang: 'MERAH' | 'BIRU' | '-' | null
  alasan_kemenangan: string | null
  status: { name: string; value: string }
  tournament_id: number
  kelas_id: number
  ronde: number
  data_pertandingan: null
  jenis: 'KUALIFIKASI' | 'ELIMINASI'
  nomor_gelanggang: number | null
  nomor_partai: string | null
  merah: PerMatchPeserta
  biru: PerMatchPeserta
  kelas: Kelas | null
}

export interface PertandinganFilter {
  kelas?: string | number | null
  nomor_gelanggang?: string | number | null
}

interface JadwalTandingPage {
  kelasList: Kelas[]
  kelas: string | null | undefined
  rondePertandinganList: { ronde: number; pertandinganList: PertandinganListItem[] }[]
  gelanggangMap: Record<string, PertandinganListItem[]>
}

function toId(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null
}

export function getPertandinganStatus(status: string | null | undefined): { name: string; value: string } {
  return pertandinganStatus(status ?? 'BELUM_DIMULAI')
}

function snapshotPeserta(peserta: PesertaRoot): PerMatchPeserta {
  if (!peserta) return null
  if ('isBye' in peserta) return { isBye: true }
  return pesilatSnapshot(peserta)
}

function composeListItem(match: MatchRow, sides: (match: MatchRow) => [PesertaRoot, PesertaRoot]): PertandinganListItem | null {
  if (match.jenis === 'KUALIFIKASI' && match.peserta_merah_id === null && match.peserta_biru_id === null) return null
  const [merah, biru] = sides(match)
  if (match.jenis === 'ELIMINASI' && (!merah || !biru)) return null

  let pemenang: PertandinganListItem['pemenang'] = match.pemenang
  let status = match.status
  if (match.jenis === 'ELIMINASI') {
    if (merah && 'isBye' in merah) {
      pemenang = 'BIRU'
      status = 'SELESAI'
    } else if (biru && 'isBye' in biru) {
      pemenang = 'MERAH'
      status = 'SELESAI'
    }
  }

  return {
    id: match.id,
    version: match.version,
    created_at: match.created_at,
    updated_at: match.updated_at,
    tanggal_pertandingan: match.tanggal_pertandingan,
    skor_merah: match.skor_merah,
    skor_biru: match.skor_biru,
    pemenang,
    alasan_kemenangan: match.alasan_kemenangan_label,
    status: getPertandinganStatus(status),
    tournament_id: match.tournament_id,
    kelas_id: match.kelas_id,
    ronde: match.ronde,
    data_pertandingan: null,
    jenis: match.jenis,
    nomor_gelanggang: match.nomor_gelanggang,
    nomor_partai: match.nomor_partai,
    merah: snapshotPeserta(merah),
    biru: snapshotPeserta(biru),
    kelas: match.kelas ?? null,
  }
}

function listItems(database: Db, tournamentId: number, keep: (match: MatchRow) => boolean, kelasId?: number): PertandinganListItem[] {
  const matches = loadMatches(database, tournamentId, kelasId)
  const { sides } = bracketResolver(matches)
  return matches.filter(keep).map((match) => composeListItem(match, sides)).filter((item) => item !== null)
}

export function prosesPertandingan(pertandingan: Pertandingan, database: Db = appDb()): PertandinganListItem | null {
  return listItems(database, pertandingan.tournament_id, (match) => match.id === pertandingan.id, pertandingan.kelas_id)[0] ?? null
}

function resolveTandingFilter(filter: PertandinganFilter): {
  kelasId: number | null
  nomorGelanggang: number | null
} {
  const kelas = filter.kelas
  const kelasId =
    kelas === 'all' || kelas === null || kelas === undefined || kelas === '' ? null : toId(kelas)

  let nomorGelanggang: number | null = null
  const venue = filter.nomor_gelanggang
  if (venue && venue !== 'not_null' && venue !== '') {
    nomorGelanggang = toId(venue)
  }
  return { kelasId, nomorGelanggang }
}

export function getPertandinganList(filter: PertandinganFilter, tournamentId: number, database: Db = appDb()): PertandinganListItem[] {
  const { kelasId, nomorGelanggang } = resolveTandingFilter(filter)
  return listItems(database, tournamentId, (match) => nomorGelanggang === null || match.nomor_gelanggang === nomorGelanggang, kelasId ?? undefined)
}

export function getPertandinganGelanggang(
  nomorGelanggang: string | number,
  tournamentId: number,
  database: Db = appDb(),
): PertandinganListItem[] {
  return getPertandinganList({ nomor_gelanggang: nomorGelanggang }, tournamentId, database)
}

export function getPertandinganAktif(nomorGelanggang: number, tournamentId: number, database: Db = appDb()): PertandinganListItem | null {
  return getPertandinganGelanggang(nomorGelanggang, tournamentId, database).find((match) => match.status.name === 'BERJALAN') ?? null
}

function getJadwalTandingPage(
  tournament: Pick<Tournament, 'id' | 'jumlah_gelanggang'> | Record<string, unknown>,
  query: { kelas?: string | number | null },
  database: Db = appDb(),
): JadwalTandingPage {
  const tournamentId = Number(tournament.id)
  const kelas =
    query.kelas === null || query.kelas === undefined ? null : String(query.kelas)
  const kelasList = listKelas(tournamentId, database)
  const { kelasId } = resolveTandingFilter({ kelas })
  const pertandinganList = listItems(database, tournamentId, () => true, kelasId ?? undefined)

  const jumlahGelanggang = toId(tournament.jumlah_gelanggang) ?? 0
  const gelanggangMap: Record<string, PertandinganListItem[]> = {}
  if (jumlahGelanggang > 0) {
    for (let index = 1; index <= jumlahGelanggang; index++) {
      gelanggangMap[String(index)] = pertandinganList.filter(
        (pertandingan) => pertandingan.nomor_gelanggang === index,
      )
    }
  }

  const rondeList = [...new Set(pertandinganList.map((pertandingan) => pertandingan.ronde))].sort(
    (a, b) => a - b,
  )
  const rondePertandinganList = rondeList.map((ronde) => ({
    ronde,
    pertandinganList: pertandinganList.filter((pertandingan) => pertandingan.ronde === ronde),
  }))

  return { kelasList, kelas, rondePertandinganList, gelanggangMap }
}

function updateGelanggang(
  tournamentId: number,
  rawValue: unknown,
  database: Db = appDb(),
): boolean {
  if (rawValue === null || rawValue === undefined || rawValue === '') return false
  const parsed = Number.parseInt(String(rawValue), 10)
  if (!Number.isFinite(parsed) || parsed < 0) return false
  updateTournament(tournamentId, { jumlah_gelanggang: parsed }, database)
  return true
}

interface UpdatePartaiInput {
  id: string | number | null | undefined
  nomor_gelanggang: string | number | null | undefined
  nomor_partai: string | number | null | undefined
}

function updatePartai(
  input: UpdatePartaiInput,
  database: Db = appDb(),
): Pertandingan | null {
  const id = toId(input.id)
  if (id === null) return null
  const pertandingan = findPertandingan(id, database)
  if (!pertandingan) return null
  const nomorGelanggang = toId(input.nomor_gelanggang)
  const nomorPartai =
    input.nomor_partai === null || input.nomor_partai === undefined || input.nomor_partai === ''
      ? null
      : String(input.nomor_partai)
  return (
    updatePertandingan(
      pertandingan.id,
      {
        nomor_gelanggang: nomorGelanggang,
        nomor_partai: nomorPartai,
        // Optimistic-concurrency token: every schedule edit advances it.
        version: pertandingan.version + 1,
      },
      database,
    ) ?? null
  )
}

export function resetGelanggang(tournamentId: number, database: Db = appDb()): void {
  database.transaction((tx) => {
    updateTournament(tournamentId, { jumlah_gelanggang: 0 }, tx)
    tx.update(pertandinganTable)
      .set({ nomor_gelanggang: null, nomor_partai: null })
      .where(eq(pertandinganTable.tournament_id, tournamentId))
      .run()
  })
}

type ScheduleErrorCode = 'NOT_FOUND' | 'INVALID_MATCH'

class ScheduleError extends Error {
  readonly code: ScheduleErrorCode

  constructor(code: ScheduleErrorCode, message: string) {
    super(message)
    this.name = 'ScheduleError'
    this.code = code
  }
}

export interface JuriSeri {
  nomor_juri: number
  nilai_merah: number
  nilai_biru: number
  hukuman_merah: number
  hukuman_biru: number
}

export function getNilai(
  pertandinganId: number,
  database: Db = appDb(),
): { juri_seri: JuriSeri[] } {
  const pertandingan = findPertandingan(pertandinganId, database)
  if (!pertandingan) {
    throw new ScheduleError('NOT_FOUND', `pertandingan ${pertandinganId} not found`)
  }
  const dewanJuri = buildDewanJuri(listTandingPenilaian(pertandingan.id, undefined, database))
  const juriSeri: JuriSeri[] = []
  for (const entry of Object.values(dewanJuri)) {
    const totalNilaiMerah = entry.penilaian
      .filter((nilai) => nilai.sudut === 'merah')
      .reduce((total, nilai) => total + nilai.nilai, 0)
    const totalNilaiBiru = entry.penilaian
      .filter((nilai) => nilai.sudut === 'biru')
      .reduce((total, nilai) => total + nilai.nilai, 0)
    if (totalNilaiMerah !== totalNilaiBiru) continue
    const hukumanMerah = entry.penilaian
      .filter((nilai) => nilai.sudut === 'merah' && nilai.nilai < 0)
      .reduce((total, nilai) => total + nilai.nilai, 0)
    const hukumanBiru = entry.penilaian
      .filter((nilai) => nilai.sudut === 'biru' && nilai.nilai < 0)
      .reduce((total, nilai) => total + nilai.nilai, 0)
    juriSeri.push({
      nomor_juri: entry.nomorJuri,
      nilai_merah: totalNilaiMerah,
      nilai_biru: totalNilaiBiru,
      hukuman_merah: hukumanMerah,
      hukuman_biru: hukumanBiru,
    })
  }
  return { juri_seri: juriSeri }
}

function toJadwalRow(
  pertandingan: PertandinganListItem,
  idx?: number,
): TandingJadwalRow {
  const row: TandingJadwalRow = {
    id: pertandingan.id,
    ronde: pertandingan.ronde,
    kelas: pertandingan.kelas?.nama ?? '',
    jenis: pertandingan.jenis,
    nomor_partai: pertandingan.nomor_partai,
    kelas_id: pertandingan.kelas?.id ?? pertandingan.kelas_id,
    nomor_gelanggang: pertandingan.nomor_gelanggang,
    merah_nama: pertandingan.merah && !('isBye' in pertandingan.merah) ? pertandingan.merah.nama : '-',
    merah_kontingen:
      pertandingan.merah && !('isBye' in pertandingan.merah)
        ? pertandingan.merah.kontingen?.nama ?? '-'
        : '-',
    biru_nama: pertandingan.biru && !('isBye' in pertandingan.biru) ? pertandingan.biru.nama : '-',
    biru_kontingen:
      pertandingan.biru && !('isBye' in pertandingan.biru)
        ? pertandingan.biru.kontingen?.nama ?? '-'
        : '-',
  }
  if (idx !== undefined) row.idx = idx
  return row
}

function sortKey(value: unknown): string | number | null {
  if (value === null || value === undefined) return null
  return typeof value === 'number' ? value : String(value)
}

function stableSortBy<T>(items: T[], key: keyof T): T[] {
  return [...items].sort((left, right) => {
    const a = sortKey(left[key])
    const b = sortKey(right[key])
    if (a === b) return 0
    if (a === null) return -1
    if (b === null) return 1
    return a > b ? 1 : -1
  })
}

function sortJadwalRows(rows: TandingJadwalRow[]): TandingJadwalRow[] {
  let ordered = stableSortBy(rows, 'ronde')
  ordered = stableSortBy(ordered, 'nomor_gelanggang')
  ordered = stableSortBy(ordered, 'nomor_partai')
  ordered = stableSortBy(ordered, 'kelas_id')
  return ordered
}

interface TandingJadwalRow {
  idx?: number
  id?: number | string
  ronde?: number | string | null
  kelas: string
  jenis?: string | null
  nomor_partai: number | string | null
  kelas_id?: number | string | null
  nomor_gelanggang: number | string | null
  merah_nama: string
  merah_kontingen: string
  biru_nama: string
  biru_kontingen: string
}

export function printTanding(database: Db, tournamentId: number, kelas?: string, venue?: string) {
  const matches = getPertandinganList({ kelas }, tournamentId, database)
  const rows = matches.filter(match =>
    match.nomor_partai !== null && match.nomor_gelanggang !== null &&
    (venue === undefined || String(match.nomor_gelanggang) === venue)
  ).map((match, index) => toJadwalRow(match, venue === undefined ? undefined : index + 1))
  return sortJadwalRows(rows)
}

export interface ScheduleGenerateResult {
  generated: boolean
  reason: 'already-generated' | null
  matches: number
}

export function scheduleTournament(row: Tournament): ScheduleTournament {
  return {
    id: row.id,
    nama: row.nama,
    jumlah_gelanggang: row.jumlah_gelanggang,
    jumlah_pool: row.jumlah_pool,
    jadwal_generated: row.jadwal_generated,
    jadwal_seni_generated: row.jadwal_seni_generated,
  }
}

function projectPeserta(peserta: PertandinganListItem['merah']): TandingPeserta {
  if (peserta === null) return null
  if ('isBye' in peserta) return { isBye: true }
  return {
    id: peserta.id,
    nama: peserta.nama,
    kontingen: peserta.kontingen ? { id: peserta.kontingen.id, nama: peserta.kontingen.nama } : null,
  }
}

function projectTandingRow(row: PertandinganListItem) {
  return {
    id: row.id,
    version: row.version,
    nomor_partai: row.nomor_partai,
    nomor_gelanggang: row.nomor_gelanggang,
    kelas: row.kelas ? { id: row.kelas.id, nama: row.kelas.nama } : null,
    jenis: row.jenis,
    status: row.status,
    pemenang: row.pemenang,
    alasan_kemenangan: row.alasan_kemenangan,
    ronde: row.ronde,
    merah: projectPeserta(row.merah),
    biru: projectPeserta(row.biru),
  }
}

export function loadJadwalTandingScreen(
  database: Db,
  tournament: Tournament,
  kelas: string | null,
): JadwalTandingScreen {
  const page = getJadwalTandingPage(tournament, { kelas }, database)

  return jadwalTandingScreenSchema.parse({
    tournament: scheduleTournament(tournament),
    kelasList: page.kelasList.map((row) => ({ id: row.id, nama: row.nama })),
    kelas: page.kelas ?? null,
    rondePertandinganList: page.rondePertandinganList.map((ronde) => ({
      ronde: ronde.ronde,
      pertandinganList: ronde.pertandinganList.map(projectTandingRow),
    })),
    gelanggangMap: Object.fromEntries(
      Object.entries(page.gelanggangMap).map(([nomor, rows]) => [
        nomor,
        rows.map(projectTandingRow),
      ]),
    ),
  })
}

export function generateTandingSchedule(database: Db, tournament: Tournament): ScheduleGenerateResult {
  if (tournament.jadwal_generated) {
    return { generated: false, reason: 'already-generated', matches: 0 }
  }

  try {
    const undians = collectBracketUndians(tournament.id, database)
    const created = generateJadwalForTournament(undians, { id: tournament.id }, database)
    return { generated: true, reason: null, matches: created.length }
  } catch (error) {
    console.error('[schedules] tanding generation failed:', error)
    throw new ApiError('INTERNAL', 'Gagal membuat jadwal tanding.')
  }
}

export function updateTandingSettings(
  database: Db,
  tournament: Tournament,
  body: TandingSettingsBody,
): void {
  if (!updateGelanggang(tournament.id, body.jumlah_gelanggang, database)) {
    throw validationError('jumlah_gelanggang', 'Jumlah gelanggang tidak valid.')
  }
}

export function updateTandingMatch(
  database: Db,
  tournament: Tournament,
  id: number,
  body: TandingMatchBody,
): void {
  const match = findPertandingan(id, database)
  if (!match || match.tournament_id !== tournament.id) {
    throw new ApiError('NOT_FOUND', 'Pertandingan tidak ditemukan.')
  }
  if (body.version !== undefined && body.version !== match.version) {
    throw new ApiError('CONFLICT', 'Jadwal telah berubah. Muat ulang data sebelum menyimpan.')
  }

  const gelanggang =
    body.nomor_gelanggang === undefined ? match.nomor_gelanggang : body.nomor_gelanggang
  const partai = body.nomor_partai === undefined ? match.nomor_partai : body.nomor_partai

  const updated = updatePartai(
    { id, nomor_gelanggang: gelanggang, nomor_partai: partai },
    database,
  )
  if (!updated) throw new ApiError('NOT_FOUND', 'Pertandingan tidak ditemukan.')
}

export function resetTandingSchedule(database: Db, tournament: Tournament): void {
  resetGelanggang(tournament.id, database)
}
