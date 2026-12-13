import { and, eq, ne, or } from 'drizzle-orm'
import { config } from '../config'
import { db as appDb, type Db } from '../db/client'
import {
  addTandingPenilaian,
  deleteLastTandingPenilaian,
  findPertandingan,
  setScoringRound,
  updatePertandingan,
} from '../db/repos'
import { pertandingan as pertandinganTable, type Pertandingan, type Tournament } from '../db/schema'
import { nowStamp } from '../db/time'
import {
  tandingGelanggangScreenSchema,
  tandingHalamanNameSchema,
  tandingHalamanScreenSchema,
  type LiveTournamentHeader,
  type RequestParams,
  type TandingGelanggangScreen,
  type TandingHalamanScreen,
} from '../../shared/live'
import { ApiError } from '../http/errors'
import { getPertandinganAktif, getPertandinganGelanggang, type PertandinganListItem } from './schedule-tanding'
import { tandingPayload, tandingPayloadForMatch, type TandingPayload } from './tanding-payload'

const TANDING_JUDGE_MIN = 1
const TANDING_JUDGE_MAX = config.scoring.judges
const TANDING_RONDE_MIN = 1
const TANDING_RONDE_MAX = config.scoring.tandingRounds

const STATUSES = ['BELUM_DIMULAI', 'BERJALAN', 'SELESAI'] as const
type TandingStatus = (typeof STATUSES)[number]

const TANDING_HALAMAN_LIST = [
  { name: 'DEWAN', label: 'Dewan Pertandingan' },
  { name: 'DISPLAY', label: 'Display Pertandingan' },
  { name: 'JURI', label: 'Juri Pertandingan' },
  { name: 'TIMER', label: 'Timer Pertandingan' },
] as const

export type TandingHalamanName = 'dewan' | 'display' | 'juri' | 'timer'

export const TANDING_HALAMAN_NAMES: ReadonlySet<string> = new Set<TandingHalamanName>([
  'dewan',
  'display',
  'juri',
  'timer',
])

interface NilaiInput {
  sudut?: unknown
  ronde?: unknown
  indikator?: unknown
  nilai?: unknown
  nilaiString?: unknown
}

interface NormalisedNilai {
  sudut: 'merah' | 'biru'
  ronde: number
  indikator: '+' | '-' | null
  nilai: number
  nilaiString?: number | string
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function toInteger(value: unknown): number | null {
  const parsed = toNumber(value)
  return parsed === null ? null : Math.trunc(parsed)
}

function toIntOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number.parseInt(String(value), 10)
  return Number.isFinite(parsed) ? parsed : null
}

function clampRonde(ronde: number): number {
  const whole = Math.trunc(ronde)
  if (whole > TANDING_RONDE_MAX) return TANDING_RONDE_MAX
  if (whole < TANDING_RONDE_MIN) return TANDING_RONDE_MIN
  return whole
}

function parseSudut(value: unknown): 'merah' | 'biru' | null {
  if (typeof value !== 'string') return null
  const text = value.trim().toLowerCase()
  return text === 'merah' || text === 'biru' ? text : null
}

function normaliseNilai(value: NilaiInput): NormalisedNilai | null {
  if (value === null || typeof value !== 'object') return null
  const sudut = parseSudut(value.sudut)
  if (sudut === null) return null
  const ronde = toInteger(value.ronde)
  if (ronde === null) return null
  const points = toNumber(value.nilai)
  if (points === null) return null

  let indikator: '+' | '-' | null = null
  if (value.indikator === '+' || value.indikator === '-') indikator = value.indikator

  const normalised: NormalisedNilai = {
    sudut,
    ronde: clampRonde(ronde),
    indikator,
    nilai: Math.trunc(points),
  }
  if (typeof value.nilaiString === 'number' && Number.isFinite(value.nilaiString)) {
    normalised.nilaiString = value.nilaiString
  } else if (typeof value.nilaiString === 'string') {
    normalised.nilaiString = value.nilaiString
  }
  return normalised
}

function normaliseStatusInput(value: unknown): TandingStatus | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') {
    if (typeof value === 'number' && Number.isFinite(value)) return null
    return null
  }
  const text = value.trim().toUpperCase()
  if (text === '') return null
  return (STATUSES as readonly string[]).includes(text) ? (text as TandingStatus) : 'BELUM_DIMULAI'
}

export function isBlankPertandinganData(raw: string | null | undefined): boolean {
  if (raw === null || raw === undefined) return true
  const text = raw.trim()
  return text === '' || text === '{}'
}

type TandingReasonCanonical = NonNullable<Pertandingan['alasan_kemenangan']>

const REASON_BY_NORMALISED: Readonly<Record<string, TandingReasonCanonical>> = {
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

const CANONICAL_REASONS: ReadonlySet<string> = new Set<TandingReasonCanonical>([
  'MENANG_ANGKA',
  'MENANG_TEKNIK',
  'MENANG_MUTLAK',
  'MENANG_WMP',
  'MENANG_UNDUR_DIRI',
  'MENANG_DISKUALIFIKASI',
  'MENANG_BYE',
  'LAINNYA',
])

interface NormalisedReason {
  canonical: TandingReasonCanonical | null
  label: string | null
}

export function normaliseReason(raw: unknown): NormalisedReason {
  if (raw === null || raw === undefined) return { canonical: null, label: null }
  const label = String(raw)
  if (label.trim() === '') return { canonical: null, label: null }
  const probe = label.trim().toLowerCase().replace(/\s+/g, ' ')
  const uppercase = probe.toUpperCase()
  if (CANONICAL_REASONS.has(uppercase)) {
    return { canonical: uppercase as TandingReasonCanonical, label }
  }
  return { canonical: REASON_BY_NORMALISED[probe] ?? 'LAINNYA', label }
}

export function getTandingMatchData(
  pertandinganId: number,
  database: Db = appDb(),
): TandingPayload | null {
  const id = toInteger(pertandinganId)
  if (id === null) return null
  return tandingPayload(id, database)
}

function touchPertandingan(pertandinganId: number, database: Db): void {
  updatePertandingan(pertandinganId, {}, database)
}

export function inputSkor(
  pertandinganId: number,
  nomorJuri: number,
  nilai: NilaiInput,
  database: Db = appDb(),
): TandingPayload | null {
  const id = toInteger(pertandinganId)
  if (id === null || !findPertandingan(id, database)) return null
  const judge = toInteger(nomorJuri)
  if (judge === null || judge < TANDING_JUDGE_MIN || judge > TANDING_JUDGE_MAX) return null
  const entry = normaliseNilai(nilai)
  if (entry === null) return null

  addTandingPenilaian(
    {
      pertandingan_id: id,
      juri_no: judge,
      sudut: entry.sudut,
      ronde: entry.ronde,
      indikator: entry.indikator,
      nilai: entry.nilai,
      nilaiString: entry.nilaiString,
    },
    database,
  )
  touchPertandingan(id, database)
  return getTandingMatchData(id, database)
}

export function hapusSkor(
  pertandinganId: number,
  nomorJuri: number,
  ronde: number,
  sudut: string,
  database: Db = appDb(),
): TandingPayload | null {
  const id = toInteger(pertandinganId)
  if (id === null || !findPertandingan(id, database)) return null
  const judge = toInteger(nomorJuri)
  if (judge === null || judge < TANDING_JUDGE_MIN || judge > TANDING_JUDGE_MAX) return null
  const corner = parseSudut(sudut)
  if (corner === null) return null
  const round = toInteger(ronde)
  if (round === null) return null

  const removed = deleteLastTandingPenilaian(id, judge, corner, round, database)
  if (!removed) return null
  touchPertandingan(id, database)
  return getTandingMatchData(id, database)
}

export function kontrolRonde(
  pertandinganId: number,
  ronde: number,
  database: Db = appDb(),
): number {
  const id = toInteger(pertandinganId)
  const requested = toNumber(ronde)
  const clamped = clampRonde(requested ?? TANDING_RONDE_MIN)
  if (id !== null && findPertandingan(id, database)) {
    setScoringRound(id, clamped, database)
  }
  return clamped
}

interface MulaiPertandinganResult {
  pertandingan: Pertandingan
  status: TandingStatus
  initialised: boolean
}

export function mulaiPertandingan(
  pertandinganId: number,
  nomorGelanggang: number | string | null | undefined = null,
  status: unknown = null,
  database: Db = appDb(),
): MulaiPertandinganResult | null {
  const id = toInteger(pertandinganId)
  if (id === null) return null
  const match = findPertandingan(id, database)
  if (!match) return null

  const requestedStatus = normaliseStatusInput(status)
  const venue = toInteger(nomorGelanggang) ?? match.nomor_gelanggang

  let initialised = false
  const updated = database.transaction((tx) => {
    if (requestedStatus === null && venue !== null) {
      tx.update(pertandinganTable)
        .set({ status: 'BELUM_DIMULAI', updated_at: nowStamp() })
        .where(
          and(
            eq(pertandinganTable.nomor_gelanggang, venue),
            eq(pertandinganTable.tournament_id, match.tournament_id),
            eq(pertandinganTable.status, 'BERJALAN'),
            ne(pertandinganTable.id, id),
          ),
        )
        .run()
    }

    updatePertandingan(
      id,
      { status: requestedStatus ?? 'BERJALAN' },
      tx,
    )

    let row = findPertandingan(id, tx) as Pertandingan
    if (isBlankPertandinganData(row.data_pertandingan)) {
      const init = tandingPayloadForMatch(row, tx)
      row = updatePertandingan(
        id,
        { data_pertandingan: JSON.stringify(init) },
        tx,
      ) as Pertandingan
      initialised = true
    }
    return row
  })

  return { pertandingan: updated, status: updated.status as TandingStatus, initialised }
}

type AnnouncementResult<T> =
  | ({ ok: true } & T)
  | { ok: false; status: 400 | 404; error: string }

interface PengumumanPemenangInput {
  pertandingan_id: unknown
  sudut: unknown
  now?: Date
  alasan_kemenangan?: unknown
  poin_merah?: unknown
  poin_biru?: unknown
  values?: Record<string, unknown>
}

interface HasilSeriEntry {
  nomor_juri: string
  pemenang: string
}

function collectHasilSeri(values: Record<string, unknown> | undefined): HasilSeriEntry[] {
  if (!values) return []
  const entries: HasilSeriEntry[] = []
  for (const [key, raw] of Object.entries(values)) {
    const match = /^pemenang_juri_(\d+)$/.exec(key)
    if (!match) continue
    const value = Array.isArray(raw) ? raw[0] : raw
    if (value === null || value === undefined || value === '') continue
    entries.push({ nomor_juri: String(match[1]), pemenang: String(value) })
  }
  // Deterministic judge order regardless of form serialisation order.
  return entries.sort((left, right) => Number(left.nomor_juri) - Number(right.nomor_juri))
}

export function pengumumanPemenangBaru(
  input: PengumumanPemenangInput,
  database: Db = appDb(),
): AnnouncementResult<{ pertandingan: Pertandingan }> {
  const id = toInteger(input.pertandingan_id)
  if (id === null) return { ok: false, status: 400, error: 'pertandingan_id is required' }
  const current = findPertandingan(id, database)
  if (!current) return { ok: false, status: 404, error: 'pertandingan not found' }
  // Later matches reference this match by id. Updating its winner changes
  // exactly one feeder without inserting another match or copying results.
  if (current.pemenang) {
    const next = database.query.pertandingan
      .findFirst({
        columns: { status: true, data_pertandingan: true },
        where: or(eq(pertandinganTable.feeder_a_id, id), eq(pertandinganTable.feeder_b_id, id)),
      })
      .sync()
    if (next && (next.status !== 'BELUM_DIMULAI' || !isBlankPertandinganData(next.data_pertandingan))) {
      return { ok: false, status: 400, error: 'Pemenang tidak dapat diubah karena pertandingan berikutnya sudah dimulai.' }
    }
  }
  const sudut = parseSudut(input.sudut)
  if (sudut === null) return { ok: false, status: 400, error: 'sudut must be merah or biru' }

  const reason = normaliseReason(input.alasan_kemenangan)
  const isMenangAngka = reason.canonical === 'MENANG_ANGKA'

  const patch: Parameters<typeof updatePertandingan>[1] = {
    status: 'SELESAI',
    pemenang: sudut === 'merah' ? 'MERAH' : 'BIRU',
    alasan_kemenangan: reason.canonical,
    alasan_kemenangan_label: reason.label,
    tanggal_pertandingan: nowStamp(input.now ?? new Date()),
  }

  if (isMenangAngka) {
    patch.skor_merah = toIntOrNull(input.poin_merah)
    patch.skor_biru = toIntOrNull(input.poin_biru)
    patch.hasil_seri = JSON.stringify(collectHasilSeri(input.values))
  } else if (sudut === 'merah') {
    patch.skor_merah = 1
    patch.skor_biru = 0
  } else {
    patch.skor_merah = 0
    patch.skor_biru = 1
  }

  const pertandingan = database.transaction((tx) => updatePertandingan(id, patch, tx)) as Pertandingan
  return {
    ok: true,
    pertandingan,
  }
}

interface TandingGelanggangPage {
  nomor_gelanggang: string
  halaman: typeof TANDING_HALAMAN_LIST
  pertandinganList: PertandinganListItem[]
  pertandinganAktif: PertandinganListItem | null
}

function getTandingGelanggangPage(
  nomorGelanggang: string | number,
  tournamentId: number,
  database: Db = appDb(),
): TandingGelanggangPage {
  const pertandinganList = getPertandinganGelanggang(nomorGelanggang, tournamentId, database)
  return {
    nomor_gelanggang: String(nomorGelanggang),
    halaman: TANDING_HALAMAN_LIST,
    pertandinganList,
    pertandinganAktif:
      pertandinganList.find((pertandingan) => pertandingan.status.name === 'BERJALAN') ?? null,
  }
}

function getTandingHalamanData(
  nomorGelanggang: string | number,
  tournamentId: number,
  database: Db = appDb(),
): PertandinganListItem | null {
  const venue = toInteger(nomorGelanggang)
  if (venue === null) return null
  return getPertandinganAktif(venue, tournamentId, database)
}

export function requireTandingInTournament(database: Db, tournamentId: number, id: number): Pertandingan {
  const match = findPertandingan(id, database)
  if (!match || match.tournament_id !== tournamentId) {
    throw new ApiError('NOT_FOUND', 'Pertandingan tidak ditemukan.')
  }
  return match
}

function liveHeader(tournament: Tournament): LiveTournamentHeader {
  return {
    id: tournament.id,
    nama: tournament.nama,
    tempat: tournament.tempat,
    waktu: tournament.waktu,
    logo_1: tournament.logo_1,
    logo_2: tournament.logo_2,
  }
}

function requireNomor(nomor: string): string {
  const value = nomor.trim()
  if (!value) throw new ApiError('BAD_REQUEST', 'Parameter nomor_gelanggang wajib diisi.')
  return value
}

function arenaPagePath(tournamentId: number, nomor: string, halaman?: TandingHalamanName): string {
  const base = `/turnamen/${tournamentId}/tanding/gelanggang/${encodeURIComponent(nomor)}`
  return halaman ? `${base}/${halaman}` : base
}

export function loadTandingGelanggangScreen(
  database: Db,
  tournament: Tournament,
  nomor: string,
): TandingGelanggangScreen {
  const nomorGelanggang = requireNomor(nomor)
  const page = getTandingGelanggangPage(nomorGelanggang, tournament.id, database)

  return tandingGelanggangScreenSchema.parse({
    role: 'admin',
    nomor_gelanggang: page.nomor_gelanggang,
    tournament: liveHeader(tournament),
    halaman: TANDING_HALAMAN_LIST.map((entry) => ({
      name: entry.name,
      label: entry.label,
      slug: entry.name.toLowerCase(),
    })),
    pertandinganList: page.pertandinganList.map(({ version: _version, ...row }) => row),
    pertandinganAktif: page.pertandinganAktif
      ? (({ version: _version, ...row }) => row)(page.pertandinganAktif)
      : null,
    currentUrl: arenaPagePath(tournament.id, page.nomor_gelanggang),
  })
}

export function loadTandingHalamanScreen(
  database: Db,
  tournament: Tournament,
  nomor: string,
  halamanRaw: string,
  requestParams: RequestParams = {},
): TandingHalamanScreen {
  const nomorGelanggang = requireNomor(nomor)
  const halaman = halamanRaw.trim().toLowerCase()
  if (!TANDING_HALAMAN_NAMES.has(halaman)) {
    throw new ApiError('NOT_FOUND', `Halaman tidak ditemukan: ${halamanRaw}`)
  }
  const role: TandingHalamanName = tandingHalamanNameSchema.parse(halaman)

  const pertandingan = getTandingHalamanData(nomorGelanggang, tournament.id, database)
  if (!pertandingan) {
    throw new ApiError(
      'NOT_FOUND',
      `Tidak ada pertandingan yang berjalan di gelanggang ${nomorGelanggang}.`,
    )
  }

  const forPrinted = Boolean(requestParams.for_printed)

  return tandingHalamanScreenSchema.parse({
    role,
    nomor_gelanggang: nomorGelanggang,
    tournament: liveHeader(tournament),
    pertandingan: (({ version: _version, ...row }) => row)(pertandingan),
    request_params: requestParams,
    forPrinted,
    initialPayload: getTandingMatchData(pertandingan.id, database),
    currentUrl: arenaPagePath(tournament.id, nomorGelanggang, role),
  })
}
