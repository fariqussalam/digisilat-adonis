/**
 * Seni pool scheduling — the P5 port of `legacy/app/Controllers/Http/JadwalSeniController.js`
 * plus the schedule query helpers of `PertandinganService.getPertandinganSeniList`
 * (`legacy/app/Services/PertandinganService.js:91-125`).
 *
 * Legacy model (audit 04 §2, §9): one `pertandingan_seni` row = one performing
 * unit; `nomor_pool` is assigned **manually** (`update-partai-seni`) or stays
 * NULL; `nomor_penampil` is seeded from the draw (`undian.nomor_undian`) as a
 * plain string. `tournament.jumlah_pool` is the only pool configuration — there
 * is no pool table. Generation only creates the match rows; it does **not**
 * assign pools.
 *
 * Preserved quirks (documented, UI-visible):
 * - schedule row order is SQLite rowid order (legacy `fetch()` without ORDER BY);
 * - print rows are sorted `kategori_id` first, then the **string**
 *   `nomor_penampil` (`"10"` before `"2"`), then `nomor_pool` for the all-pool
 *   print (underscore's stable sequential `_.sortBy`, audit 04 §2.4/B8);
 * - `resetPool` only clears `jumlah_pool` + `nomor_pool`; it leaves
 *   `nomor_penampil`, status, `data_pertandingan` and published scores untouched
 *   (`resetNomorPenampil` symmetrically leaves pools/status/scores). Both are
 *   kept exactly as legacy (audit 04 B7) — a "reset" is a scheduling reset, not a
 *   performance reset.
 *
 * Fixed hazards (documented in the task report):
 * - generation is one transaction and idempotent per
 *   `(tournament, kategori, pesilat_seni)` slot (legacy retries duplicated rows,
 *   audit 04 B5); stale draw entries whose participant row is gone are skipped
 *   instead of aborting the whole schedule;
 * - `jumlah_pool` accepts a positive integer only (legacy stored arbitrary
 *   truthy strings, audit 04 B6);
 * - the pool reset is scoped to the tournament in the URL (legacy reset
 *   pool N in every tournament, audit 04 B3);
 * - `nomor_penampil` stays free text and duplicates are still allowed on purpose:
 *   the seeded demo deliberately contains two "Penampil 1" rows and the frozen
 *   jadwal page prints them, so uniqueness would change observable UI (audit 04
 *   B33).
 */
import {
  loadKategoriSeniMap,
  loadKontingenMap,
  loadPesilatSeniMap,
} from '../db/batch'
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
import type { KategoriSeni, Kontingen, PertandinganSeni, PesilatSeni, Tournament } from '../db/schema'
import { getTipeSeni, initialiseSeniMatch, type TipeSeni } from './seni'
import { ApiError } from '../modules/errors'
import {
  jadwalSeniScreenSchema,
  seniJadwalScreenSchema,
  type JadwalSeniScreen,
  type SeniJadwalScreen,
  type SeniMatchBody,
  type SeniSettingsBody,
} from '../../shared/jadwal'
import {
  scheduleTournament,
  validationError,
  type ScheduleGenerateResult,
} from './schedule-tanding'

/* ------------------------------------------------------------------------- */
/* Screen enum (legacy `app/Enums/SeniHalaman.js`)                            */
/* ------------------------------------------------------------------------- */

export interface SeniHalamanEntry {
  name: 'DEWAN' | 'DISPLAY' | 'JURI' | 'TIMER'
  label: string
}

/** Exactly the four enum values and labels the frozen `seni/admin.edge` loops. */
export const SENI_HALAMAN_LIST: readonly SeniHalamanEntry[] = [
  { name: 'DEWAN', label: 'Dewan Pertandingan' },
  { name: 'DISPLAY', label: 'Display Pertandingan' },
  { name: 'JURI', label: 'Juri Pertandingan' },
  { name: 'TIMER', label: 'Timer Pertandingan' },
] as const

/** Whitelist for `:halaman` (legacy interpolated an arbitrary view path, audit 04 B21). */
export const SENI_HALAMAN_NAMES: ReadonlySet<string> = new Set(SENI_HALAMAN_LIST.map((entry) => entry.name.toLowerCase()))

/* ------------------------------------------------------------------------- */
/* Query parsing / row shaping                                                */
/* ------------------------------------------------------------------------- */

/** One processed schedule row — the shape `jadwal.seni` / `seni.admin` render. */
export interface SeniScheduleRow extends Omit<PertandinganSeni, 'status'> {
  /** Legacy `getPertandinganStatus` dictionary (`{name, value}`) or the fallback. */
  status: { name: string; value: string }
  kategori: KategoriSeni | null
  pesilat: PesilatSeni | null
  kontingen: Kontingen | null
}

export interface SeniScheduleFilter {
  /** `kategori` query value: `all` / id / empty / absent. */
  kategori?: unknown
  /** `nomor_pool` query value, including the legacy `"not_null"` sentinel. */
  nomorPool?: unknown
}

type PoolFilter = { mode: 'all' | 'not_null' | 'eq'; pool: number }

/** First scalar of a parsed query value (`qs` can produce arrays). */
function scalar(value: unknown): unknown {
  if (Array.isArray(value)) return value[0] ?? null
  return value
}

/** Legacy `kategori != "all" && != null && != ''`; non-numeric ids match nothing. */
function kategoriFilter(value: unknown): number | null | 'invalid' {
  const raw = scalar(value)
  if (raw === null || raw === undefined) return null
  const text = String(raw).trim()
  if (text === '' || text === 'all') return null
  const id = Number(text)
  return Number.isInteger(id) ? id : 'invalid'
}

/** Legacy `if (nomor_pool && nomor_pool != "not_null")`. */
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

/**
 * `PertandinganService.prosesPertandinganSeni`: attach
 * status/category/pesilat/kontingen.
 *
 * Batched (audit 03 §11 / audit 04): the legacy version issued 3 queries per
 * schedule row (`kategori_seni`, `pesilat_seni`, `kontingen`). The map loaders
 * below fetch each relation in one `IN (...)` query for the whole page; rows,
 * ordering and every attached value are identical.
 */
function processRows(rows: readonly PertandinganSeni[], database: Db): SeniScheduleRow[] {
  if (rows.length === 0) return []
  const kategoriMap = loadKategoriSeniMap(
    rows.map((row) => row.kategori_id),
    database,
  )
  const pesilatMap = loadPesilatSeniMap(
    rows.map((row) => row.pesilat_seni_id),
    database,
  )
  const kontingenIds = [...pesilatMap.values()]
    .map((row) => row?.kontingen_id)
    .filter((id): id is number => id !== undefined && id !== null)
  const kontingenMap = loadKontingenMap(kontingenIds, database)

  return rows.map((row) => {
    const kategori = kategoriMap.get(row.kategori_id) ?? null
    const pesilat = pesilatMap.get(row.pesilat_seni_id) ?? null
    const kontingen =
      pesilat !== null && pesilat.kontingen_id !== null
        ? (kontingenMap.get(pesilat.kontingen_id) ?? null)
        : null
    return { ...row, status: pertandinganStatus(row.status), kategori, pesilat, kontingen }
  })
}

/**
 * The legacy `getPertandinganSeniList` result: processed match rows in SQLite
 * rowid order (no ORDER BY in legacy), optionally filtered by category / pool.
 */
export function getSeniScheduleRows(
  tournamentId: number,
  filter: SeniScheduleFilter = {},
  database: Db = appDb(),
): SeniScheduleRow[] {
  const kategori = kategoriFilter(filter.kategori)
  if (kategori === 'invalid') return []

  const pool = poolFilter(filter.nomorPool)
  // Push an exact pool filter into SQL (served by
  // `ix_pertandingan_seni_tournament_pool`): the rows are re-sorted by id below,
  // so filtering before or after the relation batch produces the same list with
  // less work. Non-integer pools and the `not_null` sentinel stay in JS to keep
  // the legacy comparison semantics exactly.
  const pushDownPool = pool.mode === 'eq' && Number.isInteger(pool.pool)
  const rows = processRows(
    listPertandinganSeni(
      {
        tournamentId,
        ...(kategori === null ? {} : { kategoriId: kategori }),
        ...(pushDownPool ? { nomorPool: pool.pool } : {}),
      },
      database,
    ),
    database,
  )
    // Legacy `fetch()` returned rowid order; the repo intentionally orders by
    // pool/performer for other callers, so restore the legacy order here.
    .sort((a, b) => a.id - b.id)

  return pool.mode === 'all' ? rows : rows.filter((row) => matchesPool(row, pool))
}

/* ------------------------------------------------------------------------- */
/* Generation (`GET /pertandingan/generate-jadwal-seni`)                      */
/* ------------------------------------------------------------------------- */

export type GenerateJadwalSeniStatus = 'generated' | 'already-generated' | 'error'

export interface GenerateJadwalSeniResult {
  status: GenerateJadwalSeniStatus
  inserted: number
  error?: unknown
}

/**
 * `JadwalSeniController.generateJadwalSeni` (a GET with side effects — kept for
 * the frozen `<a>` link).
 *
 * Transactional and idempotent: every `peserta_undian` of every `type='seni'`
 * draw gets one match, and a slot that already exists is skipped. Legacy
 * inserted blindly, so a retry after a partial failure duplicated performances
 * and a failure left rows behind (audit 04 B5); here a failure rolls everything
 * back and leaves `jadwal_seni_generated` false so a retry is safe.
 */
export function generateJadwalSeni(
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
        // Legacy `KategoriSeni.findOrFail(undian.kategori_seni_id)` aborted the
        // whole generation (catch -> /tournament); keep that contract.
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
              // Legacy assigned the integer draw number to a varchar column.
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

/* ------------------------------------------------------------------------- */
/* `GET /pertandingan/jadwal/seni` locals                                     */
/* ------------------------------------------------------------------------- */

export interface JadwalSeniLocals {
  kategoriList: KategoriSeni[]
  pertandinganList: SeniScheduleRow[]
  /** Legacy passed the raw query value (`undefined` when absent). */
  kategori: string | number | null | undefined
  /** `{1: rows, 2: rows, …}` only when `jumlah_pool > 0` (legacy left it `{}`). */
  poolMap: Record<number, SeniScheduleRow[]>
}

/** `JadwalSeniController.jadwalSeni` data, exactly the frozen view locals. */
export function buildJadwalSeniLocals(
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

/* ------------------------------------------------------------------------- */
/* Pool page + active match resolution                                        */
/* ------------------------------------------------------------------------- */

export interface SeniPoolData {
  pertandinganList: SeniScheduleRow[]
  /** Legacy `_.find(status.name == 'BERJALAN')` — the running match or null. */
  pertandinganAktif: SeniScheduleRow | null
}

/** `PertandinganService.getPertandinganPool` + the `pertandinganAktif` lookup. */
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

export interface SeniPageData {
  pertandingan: SeniScheduleRow
  tipe: TipeSeni
}

/**
 * `SeniController.halaman` data: the active match of a pool plus its page family.
 *
 * Legacy threw on a pool with no `BERJALAN` match (500). The rewrite answers 404
 * for the screen (plan §6 deviation 7). Because publishing now marks the
 * performance `SELESAI` (audit 04 B17), a just-published match is used as a
 * fallback so an operator can still open/refresh the screens that displayed it.
 */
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

/* ------------------------------------------------------------------------- */
/* Mutations                                                                  */
/* ------------------------------------------------------------------------- */

/**
 * `JadwalSeniController.updatePool` — save `jumlah_pool`.
 *
 * Returns false (and changes nothing) for a missing/non-positive value. Legacy
 * stored any truthy string (including `"0"`), audit 04 B6; the frozen form only
 * offers 1–4 so no page depends on the loose behaviour.
 */
export function updatePool(tournamentId: number, jumlahPool: unknown, database: Db = appDb()): boolean {
  const raw = scalar(jumlahPool)
  if (raw === null || raw === undefined) return false
  const text = String(raw).trim()
  if (text === '') return false
  const parsed = Number(text)
  if (!Number.isInteger(parsed) || parsed < 1) return false
  updateTournament(tournamentId, { jumlah_pool: parsed }, database)
  return true
}

export interface UpdatePartaiSeniInput {
  id?: unknown
  nomor_pool?: unknown
  nomor_penampil?: unknown
}

/**
 * `JadwalSeniController.updatePartaiSeni` — manual pool + performer assignment.
 *
 * The performer number stays free text (the UI dialog is a text input and the
 * seed intentionally duplicates "1"); the pool is stored as an integer or NULL.
 */
export function updatePartaiSeni(input: UpdatePartaiSeniInput, database: Db = appDb()): boolean {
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

/**
 * `JadwalSeniController.resetPool` — `jumlah_pool = 0` and every schedule row for
 * the tournament loses its pool. Performer numbers, statuses, score trees and
 * published results are **not** cleared (legacy parity, audit 04 B7).
 */
export function resetPool(tournamentId: number, database: Db = appDb()): void {
  database.transaction((tx) => {
    const txDb = tx as unknown as Db
    for (const row of listPertandinganSeni({ tournamentId }, txDb)) {
      if (row.nomor_pool !== null) updatePertandinganSeni(row.id, { nomor_pool: null }, txDb)
    }
    updateTournament(tournamentId, { jumlah_pool: 0 }, txDb)
  })
}

/**
 * `JadwalSeniController.resetNomorPenampil` — null every performer number for the
 * tournament. Pools/statuses/scores stay (legacy parity).
 */
export function resetNomorPenampil(tournamentId: number, database: Db = appDb()): void {
  database.transaction((tx) => {
    const txDb = tx as unknown as Db
    for (const row of listPertandinganSeni({ tournamentId }, txDb)) {
      if (row.nomor_penampil !== null) updatePertandinganSeni(row.id, { nomor_penampil: null }, txDb)
    }
  })
}

export interface MulaiPertandinganSeniInput {
  id: number
  nomor_pool?: unknown
  status?: unknown
}

/**
 * `SeniController.mulaiPertandingan`.
 *
 * - empty/absent `status` ("Mulai"): every match of that pool **in the same
 *   tournament** is set back to `BELUM_DIMULAI`, then the target becomes
 *   `BERJALAN` (legacy reset the pool in every tournament and accepted the raw
 *   status verbatim; both fixed, audit 04 B3/B22);
 * - a truthy `status` ("Hentikan Pertandingan" sends `BELUM_DIMULAI`) only
 *   changes the target; invalid statuses are ignored instead of violating the
 *   schema CHECK;
 * - afterwards the match is lazily initialised when needed — including the
 *   seeded `data_pertandingan = '{}'` rows, which legacy could never initialise
 *   (audit 04 B4).
 */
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
  // The frozen jadwal page renders `data-nomor-pool=""` (a template quirk), so a
  // start from that page has no pool number. Fall back to the target row's own
  // pool instead of only resetting NULL-pool rows, otherwise two performances in
  // one pool could stay BERJALAN and the screens would resolve the wrong match.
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

/* ------------------------------------------------------------------------- */
/* Print DTOs (`cetak-jadwal/pool/:n`, `cetak-jadwal/all-pool`, `lihat-jadwal`) */
/* ------------------------------------------------------------------------- */

/** The exact legacy DOCX/`seni.jadwal` row DTO (audit 04 §2.5). */
export interface SeniPrintRow {
  id: number
  kategori: string
  kontingen: string
  nomor_penampil: string | null
  pesilat: string
  kategori_id: number
  /** Only populated by the all-pool print / `lihat-jadwal` mapping. */
  nomor_pool?: number
}

export function mapSeniPrintRow(row: SeniScheduleRow): SeniPrintRow {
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

/**
 * Reproduce the sequential `_.sortBy` chain of the legacy controllers:
 *
 * - single-pool / lihat: `sortBy(nomor_penampil)` then `sortBy(kategori_id)`
 *   => primary category, secondary performer **string**;
 * - all-pool: additionally `sortBy(nomor_pool)` before the category sort
 *   => primary category, secondary pool (numeric), tertiary performer string.
 */
export function sortSeniPrintRows(rows: readonly SeniPrintRow[], includePool = false): SeniPrintRow[] {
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

export interface BuildSeniPrintOptions {
  kategori?: unknown
  nomorPool?: unknown
  /** Add `nomor_pool` to the rows and sort it before the performer number. */
  includePool?: boolean
}

/** The DTO list both print endpoints and `lihat-jadwal` render. */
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

export interface SeniPoolDocxEntry {
  idx: number
  nomor_pool: string
  pertandinganList: SeniPrintRow[]
}

/**
 * `cetakSemuaJadwal` grouping: `_.groupBy(orderedList, 'nomor_pool')` then
 * `_.each(_.keys(poolMap))` assigning a 1-based `idx`. Integer-like object keys
 * enumerate in ascending numeric order, so pools are ascending here.
 */
export function groupSeniPoolRows(rows: readonly SeniPrintRow[]): SeniPoolDocxEntry[] {
  const grouped = new Map<number, SeniPrintRow[]>()
  for (const row of rows) {
    const pool = row.nomor_pool
    if (pool === null || pool === undefined || !Number.isFinite(Number(pool))) continue
    const key = Number(pool)
    const list = grouped.get(key)
    if (list) list.push(row)
    else grouped.set(key, [row])
  }

  return [...grouped.keys()]
    .sort((a, b) => a - b)
    .map((nomorPool, index) => ({
      idx: index + 1,
      // Legacy used the object key, i.e. a string.
      nomor_pool: String(nomorPool),
      pertandinganList: grouped.get(nomorPool)!,
    }))
}

/* ------------------------------------------------------------------------- */
/* Schedule API (`/api/turnamen/:tid/schedules/seni...`)                      */
/* ------------------------------------------------------------------------- */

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

/** `GET /schedules/seni?kategori=<all|id>`: the page locals plus the tournament header. */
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

/**
 * `GET /schedules/seni/pools[/:nomor_pool]`: the read-only pool print table.
 * A missing `nomorPool` returns the unfiltered list.
 */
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

/** PATCH a performance's pool and performer number. An omitted field keeps the stored value. */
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
  requireUnstartedSeni(tournament.id, database)
  resetPool(tournament.id, database)
}

export function resetSeniPerformerNumbers(database: Db, tournament: Tournament): void {
  requireUnstartedSeni(tournament.id, database)
  resetNomorPenampil(tournament.id, database)
}

function requireUnstartedSeni(tournamentId: number, database: Db): void {
  const matches = listPertandinganSeni({ tournamentId }, database)
  if (matches.some((match) => match.status !== 'BELUM_DIMULAI' || match.skor_akhir !== null)) {
    throw new ApiError('CONFLICT', 'Jadwal memiliki penampilan berjalan atau hasil. Reset tidak tersedia.')
  }
}
