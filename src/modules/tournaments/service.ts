/**
 * Tournament API service — the typed HTTP surface over `src/domain/tournament.ts`.
 *
 * The domain module is the single owner of the tournament rules (insert without
 * validation, transactional activation, child-first deletion, seed). This file
 * only does three things:
 *
 *   1. projects a Drizzle row to the public DTO (never leak extra columns),
 *   2. normalises blank strings to `NULL` (the legacy ConvertEmptyStringsToNull
 *      middleware did this before the controller saw the value),
 *   3. distinguishes "row missing" (`null`) from "operation failed" (throws).
 *
 * No transaction is opened here: `deleteTournamentAndData`, `activateTournament`
 * and `seedTournament` already run in the transaction their rule requires.
 */
import { ApiError } from '../../api/errors'
import type { Db } from '../../db/client'
import type { Tournament } from '../../db/schema'
import {
  activateTournament,
  createTournament,
  deleteTournamentAndData,
  deleteTournamentData,
  findTournamentById,
  getTournamentList,
  seedTournament,
  updateTournament,
  TournamentHasDataError,
  type SeedTournamentResult,
} from '../../domain/tournament'
import {
  tournamentDetailSchema,
  tournamentListSchema,
  type TournamentDetail,
  type TournamentList,
  type TournamentRow,
  type TournamentWrite,
} from '../../../shared/tournament'

/** List DTO: exactly the fields the tournament table renders. */
export function toTournamentRow(row: Tournament): TournamentRow {
  return {
    id: row.id,
    nama: row.nama,
    tempat: row.tempat,
    waktu: row.waktu,
    is_active: row.is_active,
    jadwal_generated: row.jadwal_generated,
    jadwal_seni_generated: row.jadwal_seni_generated,
  }
}

/** Detail DTO: the list fields plus logos and scheduling counters. */
export function toTournamentDetail(row: Tournament): TournamentDetail {
  return {
    ...toTournamentRow(row),
    logo_1: row.logo_1 ?? null,
    logo_2: row.logo_2 ?? null,
    jumlah_gelanggang: row.jumlah_gelanggang ?? null,
    jumlah_pool: row.jumlah_pool ?? null,
  }
}

/** `GET /api/tournaments` — oldest `id` first (`Tournament.all()`). */
export function listTournaments(database: Db): TournamentList {
  return tournamentListSchema.parse({
    tournaments: getTournamentList(database).map(toTournamentRow),
  })
}

/** `GET /api/tournaments/:id` — `null` when the row does not exist. */
export function getTournamentDetail(database: Db, id: number): TournamentDetail | null {
  const row = findTournamentById(id, database)
  return row ? tournamentDetailSchema.parse(toTournamentDetail(row)) : null
}

/** `POST /api/tournaments` — same insert as `TournamentController.save`. */
export function createTournamentRecord(database: Db, input: TournamentWrite): TournamentDetail {
  const row = createTournament(
    { nama: input.nama, tempat: input.tempat, waktu: input.waktu },
    database,
  )
  return tournamentDetailSchema.parse(toTournamentDetail(row))
}

export interface UpdateTournamentRecordInput {
  nama?: string
  tempat?: string | null
  waktu?: string | null
  /** `undefined` keeps the current logo; `null` removes it; a URL replaces it. */
  logo_1?: string | null
  logo_2?: string | null
}

/**
 * `PATCH /api/tournaments/:id` — text fields only.
 *
 * An omitted field keeps its current value; an empty string clears it to
 * `NULL` (the form's blank input and the legacy middleware agree). Logo
 * keep/replace/remove is handled by the multipart route; a JSON PATCH never
 * touches `logo_*`.
 */
export function updateTournamentRecord(
  database: Db,
  id: number,
  input: UpdateTournamentRecordInput,
): TournamentDetail | null {
  const patch: UpdateTournamentRecordInput = {}
  if (input.nama !== undefined) patch.nama = input.nama
  if (input.tempat !== undefined) patch.tempat = blankToNull(input.tempat)
  if (input.waktu !== undefined) patch.waktu = blankToNull(input.waktu)
  if (input.logo_1 !== undefined) patch.logo_1 = input.logo_1
  if (input.logo_2 !== undefined) patch.logo_2 = input.logo_2

  const row = updateTournament({ id, ...patch }, database)
  return row ? tournamentDetailSchema.parse(toTournamentDetail(row)) : null
}

/** `POST /api/tournaments/:id/activate` — `false` when the row is missing. */
export function activateTournamentRecord(database: Db, id: number): boolean {
  return activateTournament(id, database)
}

/** `DELETE /api/tournaments/:id` — children first, then the row. */
export function deleteTournamentRecord(database: Db, id: number): boolean {
  return deleteTournamentAndData(id, database)
}

/** `POST /api/tournaments/:id/seed` — `found:false` for a missing tournament. */
export function seedTournamentRecord(database: Db, id: number): SeedTournamentResult {
  try {
    return seedTournament(id, database)
  } catch (error) {
    if (error instanceof TournamentHasDataError) throw new ApiError('CONFLICT', error.message)
    throw error
  }
}

/** `POST /api/tournaments/:id/clear-data` — keeps the tournament row. */
export function clearTournamentData(database: Db, id: number): void {
  deleteTournamentData(id, database)
}

function blankToNull(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}
