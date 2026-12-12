/**
 * Shared pieces for tournament-scoped routes (`/api/turnamen/:tid/...`).
 *
 * The tournament comes from the URL. There is no "active tournament".
 */
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { db as appDb, type Db } from '../db/client'
import { tournament as tournamentTable, type Tournament } from '../db/schema'
import { ApiError } from '../modules/errors'

export const tidSchema = z.coerce.number().int().positive()

/** What every tournament-scoped handler receives. */
export type TournamentContext = {
  readonly db: Db
  readonly tournament: Tournament
}

/** Load the tournament named by `:tid`, or throw a 404. */
export function loadTournament(database: Db, tid: unknown): Tournament {
  const parsed = tidSchema.safeParse(tid)
  const row = parsed.success
    ? database.select().from(tournamentTable).where(eq(tournamentTable.id, parsed.data)).get()
    : undefined
  if (!row) throw new ApiError('NOT_FOUND', 'Turnamen tidak ditemukan.')
  return row
}

/** Use in `.resolve()` of a route file whose prefix contains `:tid`. */
export function resolveTournament({ params }: { params: Record<string, string> }): TournamentContext {
  const database = appDb()
  return { db: database, tournament: loadTournament(database, params.tid) }
}
