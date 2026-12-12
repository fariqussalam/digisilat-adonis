/**
 * Single-elimination bracket generation for tanding.
 *
 * - Template first: `settings.TEMPLATE_BAGAN` holds hand-made brackets for
 *   n = 2..19. Their bye placement is not standard, so it is used as stored.
 * - n >= 20 has no template: a standard seeded power-of-two bracket is
 *   generated (seeds 1..n, byes on the highest seeds). The old app crashed here.
 * - Round 1 is KUALIFIKASI with two pesilat ids; later rounds are ELIMINASI
 *   with two feeder match ids. A round-1 match with a missing side is finished
 *   at once (`pemenang`, `status="SELESAI"`, `alasan="Menang BYE"`), so a
 *   `[null, null]` pair becomes a finished BYE match.
 * - Whole-tournament generation runs in one transaction and sets
 *   `jadwal_generated` once at the end, so a failure cannot leave a half-built
 *   tournament behind.
 */
import {
  createEliminasi,
  createKualifikasi,
  createPertandingan,
  findKelas,
  findUndianTanding,
  getSetting,
  listKelas,
  listPesertaUndian,
  updatePertandingan,
  updateTournament,
} from '../db/repos'
import { db as appDb, transaction as appTransaction, type Db } from '../db/client'
import type { Eliminasi, Kualifikasi, Pertandingan, Tournament } from '../db/schema'
import { undianBaganPageSchema, type UndianBaganPage } from '../../shared/undian'

/** `Setting.findBy('setting_type', 'TEMPLATE_BAGAN')` key. */
export const TEMPLATE_BAGAN_SETTING = 'TEMPLATE_BAGAN'

/** The shipped template covers exactly these participant counts. */
export const TEMPLATE_MIN_PESERTA = 2
export const TEMPLATE_MAX_PESERTA = 19

/** Above the template range we synthesise a deterministic standard bracket. */
export const FALLBACK_MIN_PESERTA = 20

/** Template team cell: `"Undian:<n>"` or an empty slot (`null`). */
export type MatchupTeam = string | null

/** A mapped team cell: the `pesilat_id` key (string) or nothing. */
export type MappedTeam = string | null | undefined

export interface TemplateBagan {
  /** The participant count the bracket was authored for. */
  jumlahPeserta: number
  /** Round-1 pairs (`[["Undian:1","Undian:2"], …]`). */
  matchups: MatchupTeam[][]
}

/** Persisted template JSON (`settings.TEMPLATE_BAGAN`). */
export interface TemplateBaganSetting {
  brackets: Record<string, { jumlah: number; data: { teams: MatchupTeam[][]; results?: unknown[] } }>
}

export type BracketErrorCode =
  | 'INVALID_PESERTA'
  | 'TEMPLATE_MISSING'
  | 'INVALID_MATCHUP'
  | 'INVALID_UNDIAN'

/** Typed failure, so the caller can abort generation. */
export class BracketError extends Error {
  readonly code: BracketErrorCode

  constructor(code: BracketErrorCode, message: string) {
    super(message)
    this.name = 'BracketError'
    this.code = code
  }
}

/** The `undian` shape passed to generation. */
export interface BracketUndian {
  /** `undian.id` */
  id: number
  /** `undian.kelas_id` */
  kelas_id: number
  /** `peserta_undian` row count. */
  jumlahPeserta: number
  /** `{ pesilat_id: nomor_undian }`. */
  peserta: Record<string, number | string>
}

export interface CreatedMatch {
  pertandingan: Pertandingan
  kualifikasi?: Kualifikasi
  eliminasi?: Eliminasi
}

function isTemplateSetting(value: unknown): value is TemplateBaganSetting {
  if (typeof value !== 'object' || value === null) return false
  const brackets = (value as { brackets?: unknown }).brackets
  return typeof brackets === 'object' && brackets !== null
}

/** `JSON.parse(setting_value)` with a typed error instead of a TypeError. */
export function parseTemplateBaganSetting(settingValue: string | null | undefined): TemplateBaganSetting | null {
  if (!settingValue) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(settingValue)
  } catch {
    return null
  }
  return isTemplateSetting(parsed) ? parsed : null
}

/** Read `brackets[n]` from the setting for a raw lookup. */
export function lookupTemplateBracket(
  setting: TemplateBaganSetting,
  jumlahPeserta: number,
): { jumlah: number; data: { teams: MatchupTeam[][] } } | undefined {
  return setting.brackets[String(jumlahPeserta)]
}

/**
 * `PertandinganService.getTemplateBagan(jumlahPeserta)`.
 *
 * - n in the setting (2..19 seeded; any future entry wins) -> verbatim template;
 * - n >= 20 without a template entry -> deterministic standard bracket;
 * - n < 2 -> typed `BracketError`.
 *
 * `settingValue` may be injected by tests; otherwise it is read from the DB.
 */
export function getTemplateBagan(
  jumlahPeserta: number,
  options: { settingValue?: string | null; database?: Db } = {},
): TemplateBagan {
  if (!Number.isInteger(jumlahPeserta) || jumlahPeserta < TEMPLATE_MIN_PESERTA) {
    throw new BracketError(
      'INVALID_PESERTA',
      `cannot build a bracket for ${jumlahPeserta} peserta (minimum ${TEMPLATE_MIN_PESERTA})`,
    )
  }

  const settingValue =
    options.settingValue !== undefined
      ? options.settingValue
      : getSetting(TEMPLATE_BAGAN_SETTING, options.database ?? appDb())
  const setting = parseTemplateBaganSetting(settingValue)
  const template = setting ? lookupTemplateBracket(setting, jumlahPeserta) : undefined

  if (template) {
    if (!Array.isArray(template.data?.teams)) {
      throw new BracketError(
        'TEMPLATE_MISSING',
        `TEMPLATE_BAGAN bracket ${jumlahPeserta} has no data.teams array`,
      )
    }
    return { jumlahPeserta: template.jumlah, matchups: template.data.teams }
  }

  if (jumlahPeserta >= FALLBACK_MIN_PESERTA) {
    // Not in the shipped template: standard seeded bracket (documented above).
    return {
      jumlahPeserta,
      matchups: buildFallbackMatchups(jumlahPeserta),
    }
  }

  throw new BracketError(
    'TEMPLATE_MISSING',
    `TEMPLATE_BAGAN has no bracket for ${jumlahPeserta} peserta (template covers ${TEMPLATE_MIN_PESERTA}..${TEMPLATE_MAX_PESERTA})`,
  )
}

/** Smallest power of two >= n (n >= 2). */
export function nextPowerOfTwo(n: number): number {
  let slots = 1
  while (slots < n) slots *= 2
  return slots
}

/**
 * Classic bracket seed order for a power-of-two size.
 *
 * `standardSeedOrder(8)` -> `[1,8,4,5,2,7,3,6]`, i.e. adjacent entries form the
 * standard round-1 pairs `1v8, 4v5, 2v7, 3v6`. Byes (seeds > n) therefore fall
 * against the best seeds, which is the canonical single-elimination placement.
 */
export function standardSeedOrder(slots: number): number[] {
  let order = [1]
  let size = 1
  while (size < slots) {
    const doubled = size * 2
    const next: number[] = []
    for (const seed of order) {
      next.push(seed, doubled + 1 - seed)
    }
    order = next
    size = doubled
  }
  return order
}

/**
 * Deterministic fallback round-1 matchups for n >= 20 (and any n, the function
 * is size-agnostic). Same cell shape as the shipped template: `"Undian:k"` for
 * seeds 1..n, `null` for byes.
 */
export function buildFallbackMatchups(n: number): MatchupTeam[][] {
  if (!Number.isInteger(n) || n < TEMPLATE_MIN_PESERTA) {
    throw new BracketError('INVALID_PESERTA', `cannot build a fallback bracket for ${n} peserta`)
  }
  const slots = nextPowerOfTwo(n)
  const order = standardSeedOrder(slots)
  const teams: MatchupTeam[][] = []
  for (let i = 0; i < order.length; i += 2) {
    teams.push(
      order
        .slice(i, i + 2)
        .map((seed) => (seed <= n ? `Undian:${seed}` : null)) as MatchupTeam[],
    )
  }
  return teams
}

/**
 * `PertandinganService.mapMatchups`: `"Undian:k"` -> `pesilat_id` key.
 *
 * Matches the draw number with a loose number/string comparison via `String()`.
 */
export function mapMatchups(undian: BracketUndian, bagan: TemplateBagan): MappedTeam[][] {
  const entries = Object.entries(undian.peserta ?? {})
  const mapped: MappedTeam[][] = []
  for (const matchups of bagan.matchups) {
    const pair: MappedTeam[] = []
    for (const team of matchups) {
      if (!team) {
        pair.push(team as null)
        continue
      }
      const nomorUndian = team.substring(team.indexOf(':') + 1)
      const found = entries.find(([, value]) => String(value) === String(nomorUndian))
      pair.push(found ? found[0] : undefined)
    }
    mapped.push(pair)
  }
  return mapped
}

function parseIntOrNull(value: MappedTeam): number | null {
  if (value === null || value === undefined) return null
  const parsed = Number.parseInt(String(value), 10)
  return Number.isNaN(parsed) ? null : parsed
}

/** `_.chunk(array, 2)` for the round-feeder pairs (no underscore dependency). */
function chunkPairs<T>(items: T[]): T[][] {
  const pairs: T[][] = []
  for (let i = 0; i < items.length; i += 2) pairs.push(items.slice(i, i + 2))
  return pairs
}

/**
 * `PertandinganService.createMatchups` for one round.
 *
 * Persists the `pertandingan` row plus its `kualifikasi`/`eliminasi` child and
 * returns the created records so the caller can pair them for the next round.
 * Runs on the caller's transaction handle.
 */
export function createMatchups(
  tx: Db,
  matchups: MappedTeam[][],
  ronde: number,
  tournament: Pick<Tournament, 'id'>,
  kelasId: number,
  undianId: number | null = null,
): CreatedMatch[] {
  const created: CreatedMatch[] = []

  for (let index = 0; index < matchups.length; index++) {
    const matchup = matchups[index]!
    if (matchup.length !== 2) {
      throw new BracketError(
        'INVALID_MATCHUP',
        `ronde ${ronde} matchup ${index + 1} has ${matchup.length} teams, expected 2`,
      )
    }

    if (ronde === 1) {
      const merahId = parseIntOrNull(matchup[0])
      const biruId = parseIntOrNull(matchup[1])
      let pertandingan = createPertandingan(
        {
          tournament_id: tournament.id,
          kelas_id: kelasId,
          jenis: 'KUALIFIKASI',
          ronde,
          slot: index + 1,
          undian_id: undianId,
        },
        tx,
      )
      const kualifikasi = createKualifikasi(
        { pertandingan_id: pertandingan.id, merah_id: merahId, biru_id: biruId },
        tx,
      )

      // A missing team name parses to NaN, which is stored as NULL.
      if (merahId === null) {
        pertandingan = updatePertandingan(
          pertandingan.id,
          {
            pemenang: 'BIRU',
            status: 'SELESAI',
            alasan_kemenangan: 'MENANG_BYE',
            alasan_kemenangan_label: 'Menang BYE',
          },
          tx,
        )!
      } else if (biruId === null) {
        pertandingan = updatePertandingan(
          pertandingan.id,
          {
            pemenang: 'MERAH',
            status: 'SELESAI',
            alasan_kemenangan: 'MENANG_BYE',
            alasan_kemenangan_label: 'Menang BYE',
          },
          tx,
        )!
      }

      created.push({ pertandingan, kualifikasi })
      continue
    }

    const feeders = matchup as (CreatedMatch | undefined)[]
    const feederA = feeders[0]
    const feederB = feeders[1]
    if (!feederA || !feederB) {
      throw new BracketError(
        'INVALID_MATCHUP',
        `ronde ${ronde} matchup ${index + 1} is missing a feeder match`,
      )
    }

    let pertandingan = createPertandingan(
      {
        tournament_id: tournament.id,
        kelas_id: kelasId,
        jenis: 'ELIMINASI',
        ronde,
        slot: index + 1,
        undian_id: undianId,
      },
      tx,
    )
    const eliminasi = createEliminasi(
      {
        pertandingan_id: pertandingan.id,
        pemenang_a_id: feederA.pertandingan.id,
        pemenang_b_id: feederB.pertandingan.id,
      },
      tx,
    )
    pertandingan = updatePertandingan(
      pertandingan.id,
      { feeder_a_id: feederA.pertandingan.id, feeder_b_id: feederB.pertandingan.id },
      tx,
    )!
    created.push({ pertandingan, eliminasi })
  }

  return created
}

/**
 * `PertandinganService.generateJadwal({undian}, tournament)` minus the flag
 * write (the transaction owner sets it once — see the header).
 */
export function generateBracketForUndian(
  undian: BracketUndian,
  tournament: Pick<Tournament, 'id'>,
  database: Db = appDb(),
): Pertandingan[] {
  const bagan = getTemplateBagan(undian.jumlahPeserta, { database })
  const mapped = mapMatchups(undian, bagan)
  const kelas = findKelas(undian.kelas_id, database)
  if (!kelas) {
    throw new BracketError('INVALID_UNDIAN', `undian ${undian.id} references missing kelas ${undian.kelas_id}`)
  }

  const pertandinganList: Pertandingan[] = []
  let sisaPeserta = undian.jumlahPeserta
  let ronde = 1
  let matchups: unknown = mapped

  // `sisa` is the number of matches just created in the previous round.
  while (sisaPeserta > 1) {
    const created = createMatchups(
      database,
      matchups as MappedTeam[][],
      ronde,
      tournament,
      kelas.id,
      undian.id,
    )
    for (const match of created) pertandinganList.push(match.pertandingan)
    sisaPeserta = created.length
    matchups = chunkPairs(created)
    ronde++
  }

  return pertandinganList
}

/**
 * Transactional whole-tournament generation.
 *
 * Returns every created match. When `undians` is empty nothing is written and
 * the flag stays untouched.
 */
export function generateJadwalForTournament(
  undians: readonly BracketUndian[],
  tournament: Pick<Tournament, 'id'>,
  database?: Db,
): Pertandingan[] {
  const run = (tx: Db): Pertandingan[] => {
    const created: Pertandingan[] = []
    for (const undian of undians) {
      created.push(...generateBracketForUndian(undian, tournament, tx))
    }
    if (undians.length > 0) {
      updateTournament(tournament.id, { jadwal_generated: 1 }, tx)
    }
    return created
  }

  return database ? database.transaction(run) : appTransaction(run)
}


/**
 * Collect the per-kelas draw data that generation needs:
 * `{id, kelas_id, jumlahPeserta: peserta_undian.length,
 *   peserta: {pesilat_id: nomor_undian}}`.
 *
 * The count is the `peserta_undian` row count, not `draw_count` and not the
 * kelas' athlete count.
 */
export function collectBracketUndians(
  tournamentId: number,
  database: Db = appDb(),
): BracketUndian[] {
  const undians: BracketUndian[] = []
  for (const kelas of listKelas(tournamentId, database)) {
    const undian = findUndianTanding(tournamentId, kelas.id, database)
    if (!undian) continue
    const pesertaRows = listPesertaUndian(undian.id, database)
    const peserta: Record<string, number> = {}
    for (const pesertaRow of pesertaRows) {
      if (pesertaRow.pesilat_id === null) continue
      peserta[String(pesertaRow.pesilat_id)] = pesertaRow.nomor_undian
    }
    undians.push({
      id: undian.id,
      kelas_id: kelas.id,
      jumlahPeserta: pesertaRows.length,
      peserta,
    })
  }
  return undians
}

/**
 * `GET /draws/brackets`: the bracket gallery's page locals. The raw
 * `TEMPLATE_BAGAN` text is passed through; the React side parses it.
 */
export function bracketGalleryScreen(database: Db, tournament: Tournament): UndianBaganPage {
  return undianBaganPageSchema.parse({
    tournament: { id: tournament.id, nama: tournament.nama },
    templateBagan: getSetting(TEMPLATE_BAGAN_SETTING, database),
  })
}
