/** Tournament placements and medal totals, grouped by kontingen. */
import { db as appDb, type Db } from '../db/client'
import {
  findKontingen,
  findTournament,
  getRekapJuaraBatch as repoGetRekapJuaraBatch,
  listKontingen,
  listPertandingan,
  listPertandinganSeni,
  listPesilatSeni,
  listKategoriSeni,
  listSeniPenilaian,
  type JuaraEntry,
  type RekapJuara,
  type RekapJuaraResult,
} from '../db/repos'
import type { Kelas, Tournament } from '../db/schema'
import type { PesilatSnapshot } from '../db/snapshots'
import {
  rekapJuaraScreenSchema,
  rekapMedaliScreenSchema,
  type JuaraAthlete,
  type RekapJuaraScreen,
  type RekapMedaliScreen,
} from '../../shared/jadwal'

/* ------------------------------------------------------------------------- */
/* Types                                                                      */
/* ------------------------------------------------------------------------- */

/** `RekapService.getKelasList` — distinct kelas ids that own at least one match. */
export type KelasIdList = number[]

/** The `rekap-juara` view's `rekapJuara` object (legacy shape, never `{}`). */
export interface RekapJuaraView extends Partial<RekapJuara> {
  kelas: Kelas
  tournament: Tournament
  juaraList: JuaraEntry[]
  juara1?: JuaraEntry
  juara2?: JuaraEntry
  juara3: JuaraEntry[]
}

export interface RekapMedaliKelasRow {
  kelas_id: number
  nama: string
}

export interface RekapMedaliKontingenRow {
  id: number
  nama: string
}

export interface MedalEntry {
  jenisMedali: 'emas' | 'perak' | 'perunggu'
  pesilat: { id: number; nama: string }
  kelas: number
}

export interface MedalCount {
  emas?: number
  perak?: number
  perunggu?: number
}

export interface RekapMedaliEntry {
  kontingen: RekapMedaliKontingenRow
  medali: MedalEntry[]
  jumlah: { emas: number; perunggu: number; perak: number; total: number }
  jumlahPerKelas: Record<string, MedalCount>
}

export interface RekapMedali {
  pending: string[]
  tournament: Tournament | null
  kelasList: RekapMedaliKelasRow[]
  kontingenList: RekapMedaliKontingenRow[]
  rekapList: Record<string, RekapMedaliEntry>
}

export type RekapErrorCode = 'TOURNAMENT_NOT_FOUND' | 'KONTINGEN_NOT_FOUND'

/**
 * Kept for parity with the captured known-error fixture; the message mirrors
 * the legacy TypeError text so the server log is recognisable.
 */
export class RekapMedaliError extends Error {
  readonly code: RekapErrorCode

  constructor(code: RekapErrorCode, message: string) {
    super(message)
    this.name = 'RekapMedaliError'
    this.code = code
  }
}

/* ------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* ------------------------------------------------------------------------- */

/**
 * `RekapService.getKelasList`: `SELECT DISTINCT kelas_id FROM pertandingan
 * WHERE tournament_id = ?`. Insertion order (first match id), like the legacy
 * un-ordered DISTINCT.
 */
export function getKelasList(tournamentId: number, database: Db = appDb()): KelasIdList {
  const rows = listPertandingan({ tournamentId }, database).sort((a, b) => a.id - b.id)
  const seen = new Set<number>()
  const kelasIds: number[] = []
  for (const row of rows) {
    if (seen.has(row.kelas_id)) continue
    seen.add(row.kelas_id)
    kelasIds.push(row.kelas_id)
  }
  return kelasIds
}

/**
 * `RekapService.getRekapJuara` with the view-safe defaults (plan §8.4.3):
 * fill the legacy "empty object" failure modes with the arrays the view indexes,
 * instead of the `{}` the old view crashed on.
 */
function normaliseRekapJuara(
  rekap: RekapJuaraResult | undefined,
  kelas: Kelas,
  tournament: Tournament,
): RekapJuaraView {
  if (rekap && 'juaraList' in rekap && Array.isArray(rekap.juaraList)) {
    return {
      ...rekap,
      kelas,
      tournament,
      juaraList: rekap.juaraList,
      juara3: rekap.juara3 ?? [],
    }
  }
  return { kelas, tournament, juaraList: [], juara3: [] }
}

/**
 * `getRekapJuara` for one class.
 *
 * Uses the batched loader (`src/db/repos.ts` `getRekapJuaraBatch`) so the
 * kelas/tournament rows come from the same query batch instead of two extra
 * per-class lookups. The `rekap-juara` page iterates every class, which is why
 * the legacy per-class bracket walk was the hottest N+1 (audit 03 §11).
 */
export function getRekapJuara(
  kelasId: number,
  tournamentId: number,
  database: Db = appDb(),
): RekapJuaraView {
  const batch = repoGetRekapJuaraBatch([kelasId], tournamentId, database)
  const kelas = batch.kelases.get(kelasId)
  const tournament = batch.tournament
  if (!kelas || !tournament) {
    // Legacy findOrFail threw; the controller iteration only reaches real ids.
    throw new RekapMedaliError('TOURNAMENT_NOT_FOUND', `kelas ${kelasId}/tournament ${tournamentId} not found`)
  }
  return normaliseRekapJuara(batch.results.get(kelasId), kelas, tournament)
}

/* ------------------------------------------------------------------------- */
/* rekap-medali                                                               */
/* ------------------------------------------------------------------------- */

/** Extract the athlete from a juara entry (`{isBye:true}` carries no medal). */
function medalistOf(entry: JuaraEntry): PesilatSnapshot | null {
  return 'isBye' in entry.pesilat ? null : entry.pesilat
}

interface KontingenRow {
  id: number
  nama: string
}

/** `SELECT id, nama FROM kontingen WHERE tournament_id = ? ORDER BY nama ASC`. */
function listKontingenForTournament(tournamentId: number, database: Db): KontingenRow[] {
  // Use the repos list then re-order exactly like the legacy ORDER BY (the
  // shared repos helper sorts by id for other screens).
  return listKontingen(tournamentId, database)
    .map((row) => ({ id: row.id, nama: row.nama }))
    .sort((a, b) => (a.nama === b.nama ? 0 : a.nama > b.nama ? 1 : -1))
}

function pushMedal(
  rekapList: Record<string, RekapMedaliEntry>,
  kontingenId: number,
  medal: MedalEntry,
  kelasId: number,
  database: Db,
): void {
  const entry = rekapList[String(kontingenId)]
  if (!entry) {
    // Legacy: `rekapList[kontingen_id].medali.push(...)` -> TypeError -> 500.
    // This happens in the seeded DB (gold medalist's kontingen belongs to the
    // deleted tournament 3); the fixture records the 500, so keep failing loudly.
    const kontingen = findKontingenForError(kontingenId, database)
    throw new RekapMedaliError(
      'KONTINGEN_NOT_FOUND',
      `Cannot read property 'medali' of undefined (kontingen ${kontingenId}${kontingen ? ` "${kontingen}"` : ''} is not in the tournament's kontingen list; medal for kelas ${kelasId})`,
    )
  }
  entry.medali.push(medal)
}

function findKontingenForError(kontingenId: number, database: Db): string | null {
  return findKontingen(kontingenId, database)?.nama ?? null
}

/**
 * `RekapService.getRekapMedali` — see the module header for the one preserved
 * failure mode.
 */
/** Negative column ids keep Seni categories distinct from Tanding classes. */
function addSeniMedals(
  tournamentId: number, database: Db, columns: RekapMedaliKelasRow[],
  medals: Record<string, RekapMedaliEntry>,
) {
  const people = new Map(listPesilatSeni({ tournamentId }, database).map(person => [person.id, person]))
  const performances = listPertandinganSeni({ tournamentId }, database)
  const pending: string[] = []
  for (const category of listKategoriSeni(tournamentId, database)) {
    const column = -category.id
    const matches = performances.filter(row => row.kategori_id === category.id)
    if (!matches.length) continue
    columns.push({ kelas_id: column, nama: 'Seni · ' + category.nama })
    const results = matches.flatMap(match => {
      if (match.skor_akhir === null || match.diskualifikasi) return []
      const marks = listSeniPenilaian(match.id, undefined, database)
      if (marks.some(mark => mark.kind === 'diskualifikasi')) return []
      const person = people.get(match.pesilat_seni_id)
      if (!person) return []
      const penalties = marks.filter(row => row.kind === 'hukuman' || (row.kind === 'ganda_hukuman' && row.value > 0))
      return [{ person, score: match.skor_akhir, penalties }]
    }).sort((a, b) => b.score - a.score)

    const podium = ['emas', 'perak', 'perunggu'] as const
    for (let index = 0; index < Math.min(results.length, 3); index++) {
      const result = results[index]!
      const tied = results.filter(row => row.score === result.score)
      // Do not guess a penalty comparison or a subsequent place after a tie.
      if (tied.length > 1 && tied.some(row => row.penalties.length)) {
        pending.push(category.nama)
        break
      }
      for (const { person } of tied) {
        pushMedal(medals, person.kontingen_id ?? -1, {
          jenisMedali: podium[index]!, pesilat: { id: person.id, nama: person.nama ?? "" }, kelas: column,
        }, column, database)
      }
      if (tied.length > 1) {
        if (results.length > index + tied.length && index < 2) pending.push(category.nama)
        break
      }
    }
  }
  return pending
}

export function getRekapMedali(tournamentId: number, database: Db = appDb(), seniOnly = false): RekapMedali {
  const tournament = findTournament(tournamentId, database)
  if (!tournament) {
    throw new RekapMedaliError('TOURNAMENT_NOT_FOUND', `tournament ${tournamentId} not found`)
  }

  const kelasIds = seniOnly ? [] : getKelasList(tournamentId, database)
  // One bracket graph for every class (was: a full per-class bracket walk).
  const batch = repoGetRekapJuaraBatch(kelasIds, tournamentId, database)
  const kelasList: RekapMedaliKelasRow[] = kelasIds.map((kelasId) => {
    const kelas = batch.kelases.get(kelasId)
    return { kelas_id: kelasId, nama: kelas?.nama ?? String(kelasId) }
  })
  const kontingenList = listKontingenForTournament(tournament.id, database)

  const rekapList: Record<string, RekapMedaliEntry> = {}
  for (const kontingen of kontingenList) {
    rekapList[String(kontingen.id)] = {
      kontingen,
      medali: [],
      jumlah: { emas: 0, perunggu: 0, perak: 0, total: 0 },
      jumlahPerKelas: {},
    }
  }

  for (const kelas of kelasList) {
    const kelasRow = batch.kelases.get(kelas.kelas_id)
    if (!kelasRow) {
      throw new RekapMedaliError(
        'TOURNAMENT_NOT_FOUND',
        `kelas ${kelas.kelas_id}/tournament ${tournamentId} not found`,
      )
    }
    const rekapJuara = normaliseRekapJuara(batch.results.get(kelas.kelas_id), kelasRow, tournament)
    const gold = rekapJuara.juara1 ? medalistOf(rekapJuara.juara1) : null
    if (gold) {
      pushMedal(
        rekapList,
        gold.kontingen_id ?? -1,
        { jenisMedali: 'emas', pesilat: { id: gold.id, nama: gold.nama }, kelas: gold.kelas_id },
        kelas.kelas_id,
        database,
      )
    }
    const silver = rekapJuara.juara2 ? medalistOf(rekapJuara.juara2) : null
    if (silver) {
      pushMedal(
        rekapList,
        silver.kontingen_id ?? -1,
        { jenisMedali: 'perak', pesilat: { id: silver.id, nama: silver.nama }, kelas: silver.kelas_id },
        kelas.kelas_id,
        database,
      )
    }
    for (const bronze of rekapJuara.juara3) {
      const medalist = medalistOf(bronze)
      if (!medalist) continue
      pushMedal(
        rekapList,
        medalist.kontingen_id ?? -1,
        {
          jenisMedali: 'perunggu',
          pesilat: { id: medalist.id, nama: medalist.nama },
          kelas: medalist.kelas_id,
        },
        kelas.kelas_id,
        database,
      )
    }
  }

  const pending = addSeniMedals(tournamentId, database, kelasList, rekapList)

  // Aggregate exactly like `RekapService.js:202-236`: `total` is the plain sum
  // (no weighting), `jumlahPerKelas` always gets an entry per class (legacy
  // `_.countBy([])` returns `{}`, which is truthy).
  for (const kontingen of kontingenList) {
    const entry = rekapList[String(kontingen.id)]!
    const group: Record<string, number> = {}
    for (const medal of entry.medali) {
      group[medal.jenisMedali] = (group[medal.jenisMedali] ?? 0) + 1
    }
    entry.jumlah.emas = group.emas ?? 0
    entry.jumlah.perak = group.perak ?? 0
    entry.jumlah.perunggu = group.perunggu ?? 0
    entry.jumlah.total = entry.jumlah.emas + entry.jumlah.perak + entry.jumlah.perunggu

    const jumlahPerKelas: Record<string, MedalCount> = {}
    for (const kelas of kelasList) {
      const counts: MedalCount = {}
      for (const medal of entry.medali) {
        if (medal.kelas !== kelas.kelas_id) continue
        counts[medal.jenisMedali] = (counts[medal.jenisMedali] ?? 0) + 1
      }
      jumlahPerKelas[String(kelas.kelas_id)] = counts
    }
    entry.jumlahPerKelas = jumlahPerKelas
  }

  return { tournament, kelasList, kontingenList, rekapList, pending }
}

/* ------------------------------------------------------------------------- */
/* Screen payloads (`/api/turnamen/:tid/recaps/*`)                            */
/* ------------------------------------------------------------------------- */

/** The tournament header both recap screens use (same projection as jadwal). */
function tournamentHeader(row: Tournament) {
  return {
    id: row.id,
    nama: row.nama,
    jumlah_gelanggang: row.jumlah_gelanggang,
    jumlah_pool: row.jumlah_pool,
    jadwal_generated: row.jadwal_generated,
    jadwal_seni_generated: row.jadwal_seni_generated,
  }
}

/**
 * A `JuaraEntry` -> the printable cell. The `{isBye}` sentinel carries no
 * athlete and prints as an empty cell; both map to `null` so the screen renders `-`.
 */
function projectJuara(entry: JuaraEntry | undefined): JuaraAthlete | null {
  if (!entry) return null
  const peserta = entry.pesilat
  if ('isBye' in peserta) return null
  return {
    nama: peserta.nama,
    kontingen: peserta.kontingen?.nama ?? null,
  }
}

/** Juara screen: one block per class owning a match, in `getKelasList` (first-match) order. */
export function rekapJuaraScreen(database: Db, tournament: Tournament): RekapJuaraScreen {
  const kelasList = getKelasList(tournament.id, database)

  const juaraList = kelasList.map((kelasId) => {
    const rekap = getRekapJuara(kelasId, tournament.id, database)
    return {
      kelas: { id: rekap.kelas.id, nama: rekap.kelas.nama },
      juara1: projectJuara(rekap.juara1),
      juara2: projectJuara(rekap.juara2),
      juara3: [projectJuara(rekap.juara3[0]), projectJuara(rekap.juara3[1])] as [
        JuaraAthlete | null,
        JuaraAthlete | null,
      ],
    }
  })

  return rekapJuaraScreenSchema.parse({
    tournament: tournamentHeader(tournament),
    juaraList,
  })
}

/**
 * Medali screen. Missing per-class counters become `null`; every class always
 * gets a triple.
 */
export function rekapMedaliScreen(database: Db, tournament: Tournament, seniOnly = false): RekapMedaliScreen {
  const rekap = getRekapMedali(tournament.id, database, seniOnly)

  const kelasList = rekap.kelasList.map((row) => ({ kelas_id: row.kelas_id, nama: row.nama }))
  const kontingenList = rekap.kontingenList.map((row) => ({ id: row.id, nama: row.nama }))

  const rekapList = Object.fromEntries(
    kontingenList.map((kontingen) => {
      const entry = rekap.rekapList[String(kontingen.id)]
      const jumlah = entry?.jumlah ?? { emas: 0, perak: 0, perunggu: 0, total: 0 }
      const jumlahPerKelas = Object.fromEntries(
        kelasList.map((kelas) => {
          const counts = entry?.jumlahPerKelas[String(kelas.kelas_id)]
          return [
            String(kelas.kelas_id),
            {
              emas: counts?.emas ?? null,
              perak: counts?.perak ?? null,
              perunggu: counts?.perunggu ?? null,
            },
          ]
        }),
      )
      return [
        String(kontingen.id),
        { kontingen, jumlah: { ...jumlah }, jumlahPerKelas },
      ]
    }),
  )

  return rekapMedaliScreenSchema.parse({
    tournament: tournamentHeader(tournament),
    pending: rekap.pending,
    kelasList,
    kontingenList,
    rekapList,
  })
}
