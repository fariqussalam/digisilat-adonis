import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { db as appDb, type Db } from '../db/client'
import { tournament as tournamentTable, tournamentColumns, type Tournament } from '../db/schema'
import { ApiError } from '../http/errors'

export const tidSchema = z.coerce.number().int().positive()

export const idSchema = (message: string) => z.coerce.number({ message }).int(message).positive(message)

export type TournamentContext = { db: Db; tournament: Tournament }

export const ok = { data: { success: true as const } }

export function found<T>(value: T | null | undefined | false, message: string): T {
  if (!value) throw new ApiError('NOT_FOUND', message)
  return value
}

export function resolveTournament({ params }: { params: Record<string, string> }): TournamentContext {
  const db = appDb()
  const parsed = tidSchema.safeParse(params.tid)
  const tournament = parsed.success ? db.select(tournamentColumns).from(tournamentTable).where(eq(tournamentTable.id, parsed.data)).get() : undefined
  return { db, tournament: found(tournament, 'Turnamen tidak ditemukan.') }
}
