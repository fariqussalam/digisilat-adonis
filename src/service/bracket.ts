import { drawStage } from '../../shared/bracket'
import { and, asc, eq } from 'drizzle-orm'
import {
  findKelas,
  findUndianTanding,
  listKelas,
  listPesertaUndian,
  updateTournament,
} from '../db/repos'
import { db as appDb, transaction as appTransaction, type Db } from '../db/client'
import { nowStamp } from '../db/time'
import { pertandingan as pertandinganTable, type Pertandingan, type Tournament } from '../db/schema'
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

export type BracketErrorCode =
  | 'INVALID_PESERTA'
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
}

export function getTemplateBagan(jumlahPeserta: number): TemplateBagan {
  if (!Number.isInteger(jumlahPeserta) || jumlahPeserta < 2) {
    throw new BracketError('INVALID_PESERTA', 'Bagan membutuhkan minimal dua peserta.')
  }
  const first = drawStage(jumlahPeserta).groups[0]!.rounds[0]!
  return {
    jumlahPeserta,
    matchups: first.matches.map(match => match.slots.map(slot =>
      slot.participantId === null ? null : 'Undian:' + slot.participantId
    )),
  }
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

function insertMatch(values: Omit<typeof pertandinganTable.$inferInsert, 'created_at' | 'updated_at'>, tx: Db): Pertandingan {
  const stamp = nowStamp()
  return tx.insert(pertandinganTable).values({ created_at: stamp, updated_at: stamp, ...values }).returning().get()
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
      // An empty side is a bye: the other athlete wins without a match.
      const bye = merahId === null || biruId === null
      const pertandingan = insertMatch(
        {
          tournament_id: tournament.id,
          kelas_id: kelasId,
          jenis: 'KUALIFIKASI',
          ronde,
          slot: index + 1,
          undian_id: undianId,
          peserta_merah_id: merahId,
          peserta_biru_id: biruId,
          ...(bye ? {
            pemenang: merahId === null ? 'BIRU' : 'MERAH',
            status: 'SELESAI',
            alasan_kemenangan: 'MENANG_BYE',
            alasan_kemenangan_label: 'Menang BYE',
          } as const : {}),
        },
        tx,
      )

      created.push({ pertandingan })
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

    const pertandingan = insertMatch(
      {
        tournament_id: tournament.id,
        kelas_id: kelasId,
        jenis: 'ELIMINASI',
        ronde,
        slot: index + 1,
        undian_id: undianId,
        feeder_a_id: feederA.pertandingan.id,
        feeder_b_id: feederB.pertandingan.id,
      },
      tx,
    )
    created.push({ pertandingan })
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
  const bagan = getTemplateBagan(undian.jumlahPeserta)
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

const withPeserta = { with: { kelas: true, kontingen: true } } as const

/** Matches of a tournament (optionally one kelas) with their kelas and round-1 participants, in id order. */
export function loadMatches(database: Db, tournamentId: number, kelasId?: number) {
  return database.query.pertandingan
    .findMany({
      where: kelasId === undefined
        ? eq(pertandinganTable.tournament_id, tournamentId)
        : and(eq(pertandinganTable.tournament_id, tournamentId), eq(pertandinganTable.kelas_id, kelasId)),
      orderBy: asc(pertandinganTable.id),
      with: { kelas: true, merah: withPeserta, biru: withPeserta },
    })
    .sync()
}

export type MatchRow = ReturnType<typeof loadMatches>[number]
export type Peserta = NonNullable<MatchRow['merah']>
/** A resolved bracket side: the athlete, a bye (empty round-1 match), or not known yet. */
export type PesertaRoot = Peserta | { isBye: true } | null

/** Resolve who stands on each side of a match by following feeder winners through the bracket. */
export function bracketResolver(matches: readonly MatchRow[]) {
  const byId = new Map(matches.map((match) => [match.id, match]))

  function winner(id: number | null, seen = new Set<number>()): PesertaRoot {
    const match = id === null ? undefined : byId.get(id)
    if (!match || seen.has(match.id)) return null
    seen.add(match.id)
    if (match.jenis === 'KUALIFIKASI') {
      if (match.peserta_merah_id === null && match.peserta_biru_id === null) return { isBye: true }
      if (match.pemenang === 'MERAH') return match.merah ?? null
      if (match.pemenang === 'BIRU') return match.biru ?? null
      return null
    }
    if (match.pemenang === 'MERAH') return winner(match.feeder_a_id, seen)
    if (match.pemenang === 'BIRU') return winner(match.feeder_b_id, seen)
    return null
  }

  function sides(match: MatchRow): [PesertaRoot, PesertaRoot] {
    if (match.jenis === 'KUALIFIKASI') return [match.merah ?? null, match.biru ?? null]
    return [winner(match.feeder_a_id), winner(match.feeder_b_id)]
  }

  return { byId, sides }
}
