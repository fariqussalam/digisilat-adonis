/**
 * Tanding scheduling (`jadwal tanding`) — parity port of
 * `legacy/app/Services/PertandinganService.js` (list/proses/bracket-info) and
 * `legacy/app/Controllers/Http/JadwalTandingController.js`.
 *
 * ## P4-facing exports (import these; do not re-derive)
 *
 * - `getPertandinganList(filter, tournamentId, withoutData?)`
 *   `PertandinganService.getPertandinganList` — enriched match rows for a
 *   tournament (optional `kelas` / `nomor_gelanggang` filters). Rows invisible
 *   to legacy (orphan / unresolved feeder) are dropped exactly as before.
 * - `getPertandinganGelanggang(nomorGelanggang, tournamentId)`
 *   `getPertandinganList({nomor_gelanggang})`.
 * - `getPertandinganAktif(tournamentId)` / `(nomorGelanggang, tournamentId)`
 *   `PertandinganService.getPertandinganAktif` — the single `BERJALAN` match
 *   of a venue. The one-argument form searches the whole tournament (a
 *   tournament-wide active match) because P4's page controllers need both.
 * - `prosesPertandingan(pertandingan, database?)`
 *   `PertandinganService.prosesPertandingan` — the per-match composer used by
 *   every jadwal/print path. Response shape is the legacy row plus
 *   `merah`/`biru` (re-derived participant snapshots, `{isBye:true}` sentinel
 *   for a double-null feeder), `status` = `{name,value}` and `kelas`.
 * - `getNilai(pertandinganId)` — `JadwalTandingController.getNilai` JSON.
 * - `getBracketInfo(kelasId)`, `getJadwalTandingPage(tournament, query)`,
 *   `updateGelanggang`, `updatePartai`, `resetGelanggang`,
 *   `buildCetakSemuaJadwal`, `buildCetakJadwalGelanggang` — the controller
 *   halves of this phase.
 *
 * ## Behaviour notes / deliberate deviations
 *
 * - **No write during a GET.** Legacy `prosesPertandingan` persisted
 *   `pemenang`/`status` (`:150-160`) while rendering a match whose feeder was a
 *   double-null bye (the seeded `pertandingan#20` was produced that way). We
 *   *derive* the bye winner/status for the response and never write (audit 03
 *   §8.3.2). UI impact: the winner shows on the first render instead of after
 *   a reload; the DB is no longer mutated by page views.
 * - **Status mapping is total.** The legacy dictionary had no entry for
 *   `SEMENTARA_BERJALAN`, so `status.value` was `undefined` and the Edge view
 *   threw (audit 03 §1.4). `getPertandinganStatus` maps unknown values to
 *   `BELUM_DIMULAI`.
 * - **Insertion order.** Legacy `getPertandinganList` had no `ORDER BY`
 *   (SQLite rowid order). We sort by `id` ascending, which is that same order
 *   for every row the generator/importer writes.
 * - **`bracket-info` is reconstructed from the stored bracket** (`slot`,
 *   `feeder_a_id/b_id`, `pemenang`) instead of re-deriving it from the current
 *   draw with exact `(merah_id,biru_id)` lookups. Legacy showed an empty
 *   bracket for the seeded kelas 3 (the draw was re-run after generation, audit
 *   03 §2.8) and 500'd for kelas 5 (null feeder deref). UI impact: the bracket
 *   widget now renders the actual generated tree; markup/paths unchanged.
 *   Classes without a generated bracket still get the legacy template preview.
 * - **`getNilai` no longer 500s for an unstarted match** (audit 03 §8.3.14):
 *   the normalised score rows simply yield judges with 0-0.
 * - **Print sorting is the legacy four-pass `_.sortBy`** — the last pass is the
 *   primary key (`kelas_id`, then `nomor_partai` as a *string* `"10"<"2"`, then
 *   `nomor_gelanggang`, then `ronde`), and `idx` for the per-venue print is
 *   assigned before the re-sort exactly like `:243,261`.
 * - **DOCX content type** stays `application/octet-stream` (legacy
 *   `response.type`), even though the file is a `.docx`.
 */
import { and, eq, isNull } from 'drizzle-orm'
import { db as appDb, type Db } from '../db/client'
import {
  findKelas,
  findPertandingan,
  findPesilatWithRelations,
  findRootPertandingan,
  findTournament,
  listEliminasi,
  listKelas,
  listKualifikasi,
  listPertandingan,
  listTandingPenilaian,
  listUndian,
  PERTANDINGAN_STATUS_LABELS,
  pertandinganStatus,
  updatePertandingan,
  updateTournament,
} from '../db/repos'
import {
  eliminasi as eliminasiTable,
  kualifikasi as kualifikasiTable,
  pertandingan as pertandinganTable,
  type Kelas,
  type Pertandingan,
  type Tournament,
} from '../db/schema'
import { pesilatSnapshot, type PesilatSnapshot } from '../db/snapshots'
import { buildDewanJuri } from './payloads/tanding'
import {
  collectPesertaUndian,
  type CollectedPeserta,
} from './undian'
import { getTemplateBagan, type MatchupTeam, type TemplateBagan } from './bracket'
import { renderDocx, type TandingJadwalRow } from '../exports/docx'
import { jadwalTandingAllFilename, jadwalTandingGelanggangFilename } from '../exports/filenames'

/* ------------------------------------------------------------------------- */
/* Public types                                                               */
/* ------------------------------------------------------------------------- */

/** Re-exported for callers that print the status dictionary. */
export { PERTANDINGAN_STATUS_LABELS, pertandinganStatus }

/** Participant cell of the enriched match: full snapshot, bye sentinel or null. */
export type PerMatchPeserta = PesilatSnapshot | { isBye: true } | null

/** `prosesPertandingan` result — the legacy list-row shape. */
export interface PertandinganListItem {
  id: number
  created_at: string | null
  updated_at: string | null
  tanggal_pertandingan: string | null
  skor_merah: number | null
  skor_biru: number | null
  pemenang: 'MERAH' | 'BIRU' | '-' | null
  /** Raw legacy label (`"Menang Teknk"`, `"Menang BYE"`, …). */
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
  /** `"all"`, `null`, `""` or absent = every class; otherwise a kelas id. */
  kelas?: string | number | null
  /** `"not_null"` / falsy = no venue filter; otherwise a venue number. */
  nomor_gelanggang?: string | number | null
}

export interface JadwalTandingPage {
  kelasList: Kelas[]
  kelas: string | null | undefined
  rondePertandinganList: { ronde: number; pertandinganList: PertandinganListItem[] }[]
  gelanggangMap: Record<string, PertandinganListItem[]>
}

/* ------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* ------------------------------------------------------------------------- */

function toId(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null
}

/** `getPertandinganStatus` — total mapping (unknown -> BELUM_DIMULAI). */
export function getPertandinganStatus(status: string | null | undefined): { name: string; value: string } {
  return pertandinganStatus(status ?? 'BELUM_DIMULAI')
}

function snapshotPeserta(
  peserta: ReturnType<typeof resolvedParticipants>['merah'],
  database: Db,
): PerMatchPeserta {
  if (!peserta) return null
  if ('isBye' in peserta) return { isBye: true }
  return pesilatSnapshot(peserta, database)
}

type RootPeserta = ReturnType<typeof findRootPertandingan>

function resolvedParticipants(
  pertandingan: Pertandingan,
  database: Db,
): { merah: RootPeserta | undefined; biru: RootPeserta | undefined } {
  if (pertandingan.jenis === 'KUALIFIKASI') {
    // Round 1 stores **pesilat** ids (legacy `getPesilatTanding`), not feeder
    // match ids — the naming trap audit 03 §1.3 calls out.
    const child = listKualifikasi(pertandingan.id, database)
    return {
      merah: child?.merah_id == null ? undefined : findPesilatWithRelations(child.merah_id, database),
      biru: child?.biru_id == null ? undefined : findPesilatWithRelations(child.biru_id, database),
    }
  }
  const child = listEliminasi(pertandingan.id, database)
  if (!child) return { merah: undefined, biru: undefined }
  return {
    merah: findRootPertandingan(child.pemenang_a_id, database),
    biru: findRootPertandingan(child.pemenang_b_id, database),
  }
}

/* ------------------------------------------------------------------------- */
/* Per-match composer (`prosesPertandingan`)                                  */
/* ------------------------------------------------------------------------- */

/**
 * `PertandinganService.prosesPertandingan` — enrich one match row.
 *
 * Returns `null` exactly when legacy returned `null`:
 * - `KUALIFIKASI` without a `kualifikasi` child row (orphan — seeded #11),
 * - `KUALIFIKASI` with **both** sides null (phantom — seeded #17),
 * - `ELIMINASI` whose feeder cannot be resolved yet.
 *
 * A derived bye winner (`merah.isBye` -> BIRU, `biru.isBye` -> MERAH) is shown
 * but **not persisted** (audit 03 §8.3.2 fix).
 */
export function prosesPertandingan(
  pertandingan: Pertandingan,
  database: Db = appDb(),
): PertandinganListItem | null {
  const participants = resolvedParticipants(pertandingan, database)

  if (pertandingan.jenis === 'KUALIFIKASI') {
    const child = listKualifikasi(pertandingan.id, database)
    if (!child) return null
    if (child.merah_id === null && child.biru_id === null) return null
  } else if (!participants.merah || !participants.biru) {
    // Legacy wrote the bye winner before this check but still returned null.
    return null
  }

  let pemenang: PertandinganListItem['pemenang'] = pertandingan.pemenang
  let status = pertandingan.status
  if (pertandingan.jenis === 'ELIMINASI') {
    const merahBye = Boolean(participants.merah && 'isBye' in participants.merah)
    const biruBye = Boolean(participants.biru && 'isBye' in participants.biru)
    if (merahBye) {
      pemenang = 'BIRU'
      status = 'SELESAI'
    } else if (biruBye) {
      pemenang = 'MERAH'
      status = 'SELESAI'
    }
  }

  return {
    id: pertandingan.id,
    created_at: pertandingan.created_at,
    updated_at: pertandingan.updated_at,
    tanggal_pertandingan: pertandingan.tanggal_pertandingan,
    skor_merah: pertandingan.skor_merah,
    skor_biru: pertandingan.skor_biru,
    pemenang,
    alasan_kemenangan: pertandingan.alasan_kemenangan_label,
    status: getPertandinganStatus(status),
    tournament_id: pertandingan.tournament_id,
    kelas_id: pertandingan.kelas_id,
    ronde: pertandingan.ronde,
    data_pertandingan: null,
    jenis: pertandingan.jenis,
    nomor_gelanggang: pertandingan.nomor_gelanggang,
    nomor_partai: pertandingan.nomor_partai,
    merah: snapshotPeserta(participants.merah, database),
    biru: snapshotPeserta(participants.biru, database),
    kelas: findKelas(pertandingan.kelas_id, database) ?? null,
  }
}

/* ------------------------------------------------------------------------- */
/* Lists / active match                                                       */
/* ------------------------------------------------------------------------- */

/**
 * `PertandinganService.getPertandinganList({kelas,nomor_gelanggang}, id, withoutData)`.
 *
 * `kelas`/`nomor_gelanggang` accept the legacy query strings (`"all"`,
 * `"not_null"`). Rows are returned in insertion (`id`) order.
 */
export function getPertandinganList(
  filter: PertandinganFilter,
  tournamentId: number,
  withoutData = true,
  database: Db = appDb(),
): PertandinganListItem[] {
  const kelas = filter.kelas
  const kelasId =
    kelas === 'all' || kelas === null || kelas === undefined || kelas === ''
      ? null
      : toId(kelas)

  let nomorGelanggang: number | null = null
  const venue = filter.nomor_gelanggang
  if (venue && venue !== 'not_null' && venue !== '') {
    nomorGelanggang = toId(venue)
  }

  const rows = listPertandingan(
    {
      tournamentId,
      ...(kelasId === null ? {} : { kelasId }),
      ...(nomorGelanggang === null ? {} : { nomorGelanggang }),
    },
    database,
  ).sort((a, b) => a.id - b.id)

  const responseList: PertandinganListItem[] = []
  for (const row of rows) {
    const resp = prosesPertandingan(row, database)
    if (!resp) continue
    if (withoutData) resp.data_pertandingan = null
    responseList.push(resp)
  }
  return responseList
}

/** `PertandinganService.getPertandinganGelanggang`. */
export function getPertandinganGelanggang(
  nomorGelanggang: string | number,
  tournamentId: number,
  database: Db = appDb(),
): PertandinganListItem[] {
  return getPertandinganList({ nomor_gelanggang: nomorGelanggang }, tournamentId, true, database)
}

/**
 * `PertandinganService.getPertandinganAktif` (the `BERJALAN` match).
 *
 * - `(tournamentId)` — first running match anywhere in the tournament,
 * - `(nomorGelanggang, tournamentId)` — first running match in that venue.
 */
export function getPertandinganAktif(tournamentId: number, database?: Db): PertandinganListItem | null
export function getPertandinganAktif(
  nomorGelanggang: number,
  tournamentId: number,
  database?: Db,
): PertandinganListItem | null
export function getPertandinganAktif(
  nomorGelanggangOrTournamentId: number,
  tournamentIdOrDatabase?: number | Db,
  database?: Db,
): PertandinganListItem | null {
  const hasVenue = typeof tournamentIdOrDatabase === 'number'
  const activeDatabase =
    (tournamentIdOrDatabase && typeof tournamentIdOrDatabase === 'object'
      ? tournamentIdOrDatabase
      : database) ?? appDb()
  const list = hasVenue
    ? getPertandinganList(
        { nomor_gelanggang: nomorGelanggangOrTournamentId },
        tournamentIdOrDatabase,
        true,
        activeDatabase,
      )
    : getPertandinganList({}, nomorGelanggangOrTournamentId, true, activeDatabase)
  return list.find((pertandingan) => pertandingan.status.name === 'BERJALAN') ?? null
}

/* ------------------------------------------------------------------------- */
/* `jadwal/tanding` page data                                                 */
/* ------------------------------------------------------------------------- */

/**
 * `JadwalTandingController.jadwalTanding:72-105` locals:
 * `{kelasList, kelas, rondePertandinganList, gelanggangMap}`.
 */
export function getJadwalTandingPage(
  tournament: Pick<Tournament, 'id' | 'jumlah_gelanggang'> | Record<string, unknown>,
  query: { kelas?: string | number | null },
  database: Db = appDb(),
): JadwalTandingPage {
  const tournamentId = Number(tournament.id)
  const kelas =
    query.kelas === null || query.kelas === undefined ? null : String(query.kelas)
  const kelasList = listKelas(tournamentId, database)
  const pertandinganList = getPertandinganList({ kelas }, tournamentId, true, database)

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

/* ------------------------------------------------------------------------- */
/* Mutations (update-gelanggang / update-partai / reset-gelanggang)           */
/* ------------------------------------------------------------------------- */

/**
 * `updateGelanggang:107-118`. Returns false when the posted value is absent /
 * not a non-negative integer (legacy redirected without writing for a falsy
 * value and happily stored junk; the STRICT schema rejects junk — plan
 * §8.2.5/§8.2.6 validation, documented).
 */
export function updateGelanggang(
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

export interface UpdatePartaiInput {
  id: string | number | null | undefined
  nomor_gelanggang: string | number | null | undefined
  nomor_partai: string | number | null | undefined
}

/**
 * `updatePartai:120-129`. Returns the updated row, or `null` for an unknown id
 * (legacy threw a null dereference -> 500; the HTTP layer answers 404).
 */
export function updatePartai(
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
      { nomor_gelanggang: nomorGelanggang, nomor_partai: nomorPartai },
      database,
    ) ?? null
  )
}

/**
 * `resetGelanggang:131-140`: count 0 + every tournament match back to
 * `BELUM_DIMULAI` with no venue. Legacy kept `nomor_partai`, winners, scores and
 * `jadwal_generated` — reproduced deliberately.
 */
export function resetGelanggang(tournamentId: number, database: Db = appDb()): void {
  database.transaction((tx) => {
    updateTournament(tournamentId, { jumlah_gelanggang: 0 }, tx)
    tx.update(pertandinganTable)
      .set({ nomor_gelanggang: null, status: 'BELUM_DIMULAI' })
      .where(eq(pertandinganTable.tournament_id, tournamentId))
      .run()
  })
}

/* ------------------------------------------------------------------------- */
/* bracket-info                                                               */
/* ------------------------------------------------------------------------- */

export interface BracketInfoDisplayTeam {
  pesilat_id: number
  nomor_undian: number
  nama: string
  kontingen: string | null
}

export interface BracketInfo {
  kelas: Kelas
  tournament: Tournament | null
  undian: ReturnType<typeof listUndian>[number] | null
  pesertaUndian: CollectedPeserta[]
  bagan: TemplateBagan | null
  teams: (CollectedPeserta | null | undefined)[][]
  bracketData: {
    teams: (string | null)[][]
    results: (number | null)[][][]
  }
}

interface LegacyRoundResult {
  winner: number | null
  result: (number | null)[]
  pertandingan_id: number | null
}

/** `Kualifikasi.query().where({merah_id, biru_id})`, NULL-aware. */
function findKualifikasiByPesilat(
  merahId: number | null,
  biruId: number | null,
  database: Db,
): { pertandingan_id: number } | undefined {
  const merahClause = merahId === null ? isNull(kualifikasiTable.merah_id) : eq(kualifikasiTable.merah_id, merahId)
  const biruClause = biruId === null ? isNull(kualifikasiTable.biru_id) : eq(kualifikasiTable.biru_id, biruId)
  return database
    .select({ pertandingan_id: kualifikasiTable.pertandingan_id })
    .from(kualifikasiTable)
    .where(and(merahClause, biruClause))
    .get()
}

/** `Eliminasi.query().where({pemenang_a_id, pemenang_b_id})`, NULL-aware. */
function findEliminasiByFeeders(
  feederA: number | null,
  feederB: number | null,
  database: Db,
): { pertandingan_id: number } | undefined {
  // Legacy queried `where({pemenang_b_id: null})`, which matched nothing; a null
  // feeder therefore resolves to "not found" (and crashed later — guarded here).
  if (feederA === null && feederB === null) return undefined
  const aClause = feederA === null ? isNull(eliminasiTable.pemenang_a_id) : eq(eliminasiTable.pemenang_a_id, feederA)
  const bClause = feederB === null ? isNull(eliminasiTable.pemenang_b_id) : eq(eliminasiTable.pemenang_b_id, feederB)
  return database
    .select({ pertandingan_id: eliminasiTable.pertandingan_id })
    .from(eliminasiTable)
    .where(and(aClause, bClause))
    .get()
}

function findEliminasiByFeeder(
  side: 'a' | 'b',
  feederId: number,
  database: Db,
): { pertandingan_id: number } | undefined {
  const column = side === 'a' ? eliminasiTable.pemenang_a_id : eliminasiTable.pemenang_b_id
  return database
    .select({ pertandingan_id: eliminasiTable.pertandingan_id })
    .from(eliminasiTable)
    .where(eq(column, feederId))
    .get()
}

/** `mapUndianToBagan` (`PertandinganService.js:403-421`) — skips missing entries. */
function mapUndianToBaganMatchups(
  pesertaUndian: readonly CollectedPeserta[],
  matchups: MatchupTeam[][],
): (CollectedPeserta | null | undefined)[][] {
  return matchups.map((matchup) => {
    const mapped: (CollectedPeserta | null | undefined)[] = []
    for (const team of matchup) {
      if (team !== null && team.length > 0) {
        const nomor = Number(team.substring(team.indexOf(':') + 1))
        const pasangan = pesertaUndian.find((peserta) => peserta.nomor_undian === nomor)
        if (pasangan) mapped.push(pasangan)
      } else {
        mapped.push(team as null)
      }
    }
    return mapped
  })
}

/**
 * `PertandinganService.getFirstRoundMatchups:423-482` verbatim.
 *
 * The exact `(merah_id,biru_id)` lookups are the legacy algorithm: when the draw
 * was re-run after generation (the seeded kelas 3), every lookup misses and the
 * returned array is empty — the bracket JSON legitimately carries `results:[[]]`.
 * The rewrite reproduces that payload (lead-confirmed parity requirement).
 */
function getFirstRoundMatchups(
  teams: (CollectedPeserta | null | undefined)[][],
  database: Db,
): LegacyRoundResult[] {
  const firstRoundResult: LegacyRoundResult[] = []
  for (const team of teams) {
    if (team[0] == null && team[1] == null) {
      firstRoundResult.push({ winner: null, result: [null, null], pertandingan_id: null })
      continue
    }
    if (team[0] == null || team[1] == null) {
      const result: LegacyRoundResult = { winner: null, result: [null, null], pertandingan_id: null }
      if (team[1] == null) {
        result.winner = team[0]!.pesilat_id
        const kualifikasi = findKualifikasiByPesilat(result.winner, null, database)
        if (kualifikasi) result.pertandingan_id = kualifikasi.pertandingan_id
      } else {
        result.winner = team[1]!.pesilat_id
        const kualifikasi = findKualifikasiByPesilat(null, result.winner, database)
        if (kualifikasi) result.pertandingan_id = kualifikasi.pertandingan_id
      }
      firstRoundResult.push(result)
      continue
    }

    const merahId = team[0]!.pesilat_id
    const biruId = team[1]!.pesilat_id
    const kualifikasi = findKualifikasiByPesilat(merahId, biruId, database)
    // Legacy `if (kualifikasi) { … }` — a miss pushes NOTHING, which is what
    // produces the empty `results` array on the seeded kelas 3.
    if (!kualifikasi) continue

    const pertandingan = findPertandingan(kualifikasi.pertandingan_id, database)
    if (!pertandingan) continue
    firstRoundResult.push({
      winner: winnerFromMatch(pertandingan, merahId, biruId),
      result:
        pertandingan.skor_merah !== null && pertandingan.skor_biru !== null
          ? [pertandingan.skor_merah, pertandingan.skor_biru]
          : legacyPemenangResult(pertandingan),
      pertandingan_id: pertandingan.id,
    })
  }
  return firstRoundResult
}

/** Legacy bracket cell: real scores when both are set, else `[1,0]/[0,1]` from `pemenang`. */
function legacyPemenangResult(pertandingan: Pertandingan): (number | null)[] {
  if (pertandingan.pemenang === 'MERAH') return [1, 0]
  if (pertandingan.pemenang === 'BIRU') return [0, 1]
  return [null, null]
}

function winnerFromMatch(
  pertandingan: Pertandingan,
  merahId: number | null,
  biruId: number | null,
): number | null {
  if (pertandingan.skor_merah !== null && pertandingan.skor_biru !== null) {
    // Legacy `skor_merah >= skor_biru ⇒ merah` (a 0-0 result picks red).
    return pertandingan.skor_merah >= pertandingan.skor_biru ? merahId : biruId
  }
  if (pertandingan.pemenang === 'MERAH') return merahId
  if (pertandingan.pemenang === 'BIRU') return biruId
  return null
}

/**
 * `PertandinganService.getRoundResult:484-532` verbatim, with the legacy null
 * dereferences guarded (legacy 500'd for the seeded kelas 5; the frozen client
 * simply shows an empty bracket in that case).
 */
function getRoundResult(
  matchups: { winner: number | null; pertandingan_id: number | null }[][],
  database: Db,
): LegacyRoundResult[] {
  const newMatchups: LegacyRoundResult[] = []
  for (const pair of matchups) {
    const first = pair[0]
    const second = pair[1]
    const result: LegacyRoundResult = { winner: null, result: [null, null], pertandingan_id: null }

    if (!first) {
      newMatchups.push(result)
      continue
    }
    if (!second) {
      // Legacy `m[1].pertandingan_id` on an odd chunk -> TypeError.
      result.winner = first.winner
      newMatchups.push(result)
      continue
    }
    if (first.pertandingan_id === null) {
      result.winner = second.winner
      if (second.pertandingan_id !== null) {
        const eliminasi = findEliminasiByFeeder('b', second.pertandingan_id, database)
        result.pertandingan_id = eliminasi?.pertandingan_id ?? null
      }
      newMatchups.push(result)
      continue
    }
    if (second.pertandingan_id === null) {
      result.winner = first.winner
      const eliminasi = findEliminasiByFeeder('a', first.pertandingan_id, database)
      result.pertandingan_id = eliminasi?.pertandingan_id ?? null
      newMatchups.push(result)
      continue
    }

    const eliminasi = findEliminasiByFeeders(first.pertandingan_id, second.pertandingan_id, database)
    if (!eliminasi) {
      newMatchups.push(result)
      continue
    }
    const pertandingan = findPertandingan(eliminasi.pertandingan_id, database)
    if (!pertandingan) {
      newMatchups.push(result)
      continue
    }
    newMatchups.push({
      winner: winnerFromMatch(pertandingan, first.winner, second.winner),
      result:
        pertandingan.skor_merah !== null && pertandingan.skor_biru !== null
          ? [pertandingan.skor_merah, pertandingan.skor_biru]
          : legacyPemenangResult(pertandingan),
      pertandingan_id: pertandingan.id,
    })
  }
  return newMatchups
}

function chunkPairsLegacy<T>(items: T[]): T[][] {
  const pairs: T[][] = []
  for (let i = 0; i < items.length; i += 2) pairs.push(items.slice(i, i + 2))
  return pairs
}

/**
 * `PertandinganService.getBracketInfo` — byte-shape parity with the legacy JSON
 * (including its `[[]]`/misaligned-results quirks for a re-drawn bracket).
 * See the module header for why the rebuild-from-stored-bracket alternative is
 * not shipped: the frozen client consumes exactly this payload.
 */
export function getBracketInfo(kelasId: number, database: Db = appDb()): BracketInfo {
  const kelas = findKelas(kelasId, database)
  if (!kelas) {
    throw new ScheduleError('NOT_FOUND', `kelas ${kelasId} not found`)
  }
  const tournament = findTournament(kelas.tournament_id, database) ?? null
  const undianList = listUndian(tournament?.id ?? kelas.tournament_id, 'tanding', database)
  const undian = undianList.find((row) => row.kelas_id === kelas.id) ?? null

  // Legacy `collectPesertaUndian` returns `peserta_undian` in insertion (rowid)
  // order — NOT nomor_undian order (the draw was mutated in place).
  const pesertaUndian = undian ? collectPesertaUndian(undian.id, database) : []

  let bagan: TemplateBagan | null = null
  try {
    bagan = getTemplateBagan(pesertaUndian.length, { database })
  } catch {
    bagan = null
  }

  const teams = mapUndianToBaganMatchups(pesertaUndian, bagan?.matchups ?? [])

  const initialTeams: (string | null)[][] = teams.map((pair) => {
    const red = pair[0] == null ? null : `${pair[0].nama} | ${pair[0].kontingen}`
    const blue = pair[1] == null ? null : `${pair[1].nama} | ${pair[1].kontingen}`
    return [red, blue]
  })

  const firstRoundResult = getFirstRoundMatchups(teams, database)
  const bracketData: BracketInfo['bracketData'] = {
    teams: initialTeams,
    results: [firstRoundResult.map((entry) => entry.result)],
  }

  let sisaPeserta = firstRoundResult.length
  let matchups = firstRoundResult.map((entry) => ({
    winner: entry.winner,
    pertandingan_id: entry.pertandingan_id,
  }))
  while (sisaPeserta > 1) {
    const roundResults = chunkPairsLegacy(matchups).flatMap((pair) =>
      getRoundResult([pair as { winner: number | null; pertandingan_id: number | null }[]], database),
    )
    sisaPeserta = roundResults.length
    bracketData.results.push(roundResults.map((entry) => entry.result))
    matchups = roundResults.map((entry) => ({
      winner: entry.winner,
      pertandingan_id: entry.pertandingan_id,
    }))
  }

  return { kelas, tournament, undian, pesertaUndian, bagan, teams, bracketData }
}

export type ScheduleErrorCode = 'NOT_FOUND' | 'INVALID_MATCH'

export class ScheduleError extends Error {
  readonly code: ScheduleErrorCode

  constructor(code: ScheduleErrorCode, message: string) {
    super(message)
    this.name = 'ScheduleError'
    this.code = code
  }
}

/* ------------------------------------------------------------------------- */
/* get-nilai (Menang Angka tie-break helper)                                  */
/* ------------------------------------------------------------------------- */

export interface JuriSeri {
  nomor_juri: number
  nilai_merah: number
  nilai_biru: number
  hukuman_merah: number
  hukuman_biru: number
}

/**
 * `JadwalTandingController.getNilai:283-309` — every judge whose red total
 * equals the blue total (0 == 0 included, legacy quirk kept).
 */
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

/* ------------------------------------------------------------------------- */
/* DOCX jadwal prints                                                         */
/* ------------------------------------------------------------------------- */

/** One legacy print row (`JadwalTandingController.js:201-218,245-263`). */
export function toJadwalRow(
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

/**
 * Legacy print ordering: `_.sortBy` four times, last pass primary —
 * `kelas_id` > `nomor_partai` (string!) > `nomor_gelanggang` > `ronde`.
 */
export function sortJadwalRows(rows: TandingJadwalRow[]): TandingJadwalRow[] {
  let ordered = stableSortBy(rows, 'ronde')
  ordered = stableSortBy(ordered, 'nomor_gelanggang')
  ordered = stableSortBy(ordered, 'nomor_partai')
  ordered = stableSortBy(ordered, 'kelas_id')
  return ordered
}

export interface CetakJadwalResult {
  filename: string
  buffer: Buffer
}

export interface CetakOptions {
  /** Injectable epoch-ms for deterministic `.docx` names in tests. */
  nowMs?: number
  database?: Db
}

/**
 * `JadwalTandingController.cetakSemuaJadwal:193-234`.
 *
 * Only matches with a `nomor_partai` **and** a `nomor_gelanggang` are printed;
 * unnumbered/unassigned matches are silently dropped exactly like legacy.
 */
export async function buildCetakSemuaJadwal(
  filter: { kelas?: string | number | null },
  tournamentId: number,
  options: CetakOptions = {},
): Promise<CetakJadwalResult> {
  const database = options.database ?? appDb()
  const pertandinganList = getPertandinganList({ kelas: filter.kelas }, tournamentId, true, database)
  const rows = pertandinganList
    .filter((pertandingan) => pertandingan.nomor_partai !== null && pertandingan.nomor_gelanggang !== null)
    .map((pertandingan) => toJadwalRow(pertandingan))
  const orderedList = sortJadwalRows(rows)
  const buffer = await renderDocx('template-gelanggang-list-all.docx', {
    pertandinganList: orderedList,
  })
  return {
    filename: jadwalTandingAllFilename(options.nowMs ?? Date.now()),
    buffer,
  }
}

/**
 * `JadwalTandingController.cetakJadwal:236-281` — per-venue print. `idx` is
 * assigned over the filtered list *before* the sort (legacy quirk), so the
 * "No" column can be out of order.
 */
export async function buildCetakJadwalGelanggang(
  filter: { kelas?: string | number | null; nomor_gelanggang?: string | number | null },
  tournamentId: number,
  options: CetakOptions = {},
): Promise<CetakJadwalResult> {
  const database = options.database ?? appDb()
  const pertandinganList = getPertandinganList({ kelas: filter.kelas }, tournamentId, true, database)
  const nomorGelanggang = filter.nomor_gelanggang ?? null
  const rows: TandingJadwalRow[] = []
  let idx = 1
  for (const pertandingan of pertandinganList) {
    if (pertandingan.nomor_partai === null) continue
    // Legacy loose `==` against the query string.
    if (pertandingan.nomor_gelanggang === null) continue
    if (String(pertandingan.nomor_gelanggang) !== String(nomorGelanggang)) continue
    rows.push(toJadwalRow(pertandingan, idx))
    idx++
  }
  const orderedList = sortJadwalRows(rows)
  const buffer = await renderDocx('template-gelanggang-list.docx', {
    jadwalList: [
      {
        nomor_gelanggang: nomorGelanggang ?? '',
        pertandinganList: orderedList,
      },
    ],
  })
  return {
    filename: jadwalTandingGelanggangFilename(nomorGelanggang ?? '', options.nowMs ?? Date.now()),
    buffer,
  }
}

