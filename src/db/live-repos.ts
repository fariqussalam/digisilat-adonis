import { and, eq, sql } from 'drizzle-orm'
import type { LiveMatchType, LiveTimer } from '../../shared/realtime'
import type { MatchStatus } from '../../shared/match-state'
import { db as appDb, type Db } from './client'
import { matchTimer, pertandingan, pertandinganSeni } from './schema'
import { nowStamp } from './time'

type MatchStorageType = 'tanding' | 'seni'

function storageType(type: LiveMatchType): MatchStorageType {
  return type === 'tanding' ? 'tanding' : 'seni'
}

function handle(database?: Db): Db {
  return database ?? appDb()
}

export function readMatchVersion(matchId: number, type: LiveMatchType, database?: Db): number {
  const db = handle(database)
  const row =
    type === 'tanding'
      ? db
          .select({ version: pertandingan.version })
          .from(pertandingan)
          .where(eq(pertandingan.id, matchId))
          .get()
      : db
          .select({ version: pertandinganSeni.version })
          .from(pertandinganSeni)
          .where(eq(pertandinganSeni.id, matchId))
          .get()
  return row?.version ?? 0
}

export function bumpMatchVersion(matchId: number, type: LiveMatchType, database?: Db): number {
  const db = handle(database)
  const row =
    type === 'tanding'
      ? db
          .update(pertandingan)
          .set({ version: sql`${pertandingan.version} + 1` })
          .where(eq(pertandingan.id, matchId))
          .returning({ version: pertandingan.version })
          .get()
      : db
          .update(pertandinganSeni)
          .set({ version: sql`${pertandinganSeni.version} + 1` })
          .where(eq(pertandinganSeni.id, matchId))
          .returning({ version: pertandinganSeni.version })
          .get()
  if (!row) throw new Error(`bumpMatchVersion: no ${type} match with id ${matchId}`)
  return row.version
}

export function readMatchTimer(matchId: number, type: LiveMatchType, database?: Db): LiveTimer | null {
  const db = handle(database)
  const row = db
    .select()
    .from(matchTimer)
    .where(
      and(
        eq(matchTimer.match_type, storageType(type)),
        eq(matchTimer.pertandingan_id, matchId),
      ),
    )
    .get()
  if (!row) return null
  return {
    mode: row.mode,
    running: row.running === 1,
    startedAt: row.started_at,
    durationSeconds: row.duration_seconds,
    updatedAt: row.updated_at,
  }
}

export function writeMatchTimer(
  matchId: number,
  type: LiveMatchType,
  timer: LiveTimer,
  database?: Db,
): void {
  const db = handle(database)
  const values = {
    mode: timer.mode,
    running: timer.running ? 1 : 0,
    started_at: timer.startedAt,
    duration_seconds: timer.durationSeconds,
    updated_at: timer.updatedAt,
  }
  db.insert(matchTimer)
    .values({
      match_type: storageType(type),
      pertandingan_id: matchId,
      ...values,
    })
    .onConflictDoUpdate({
      target: [matchTimer.match_type, matchTimer.pertandingan_id],
      set: values,
    })
    .run()
}

export function clearMatchTimer(matchId: number, type: LiveMatchType, database?: Db): void {
  const db = handle(database)
  db.delete(matchTimer)
    .where(
      and(
        eq(matchTimer.match_type, storageType(type)),
        eq(matchTimer.pertandingan_id, matchId),
      ),
    )
    .run()
}

export function readMatchStatus(
  matchId: number,
  type: LiveMatchType,
  database?: Db,
): MatchStatus | null {
  const db = handle(database)
  const row =
    type === 'tanding'
      ? db
          .select({ status: pertandingan.status })
          .from(pertandingan)
          .where(eq(pertandingan.id, matchId))
          .get()
      : db
          .select({ status: pertandinganSeni.status })
          .from(pertandinganSeni)
          .where(eq(pertandinganSeni.id, matchId))
          .get()
  return row?.status ?? null
}

export function setMatchStatus(
  matchId: number,
  type: LiveMatchType,
  status: MatchStatus,
  database?: Db,
): void {
  const db = handle(database)
  const stamp = nowStamp()
  if (type === 'tanding') {
    db.update(pertandingan)
      .set({ status, updated_at: stamp })
      .where(eq(pertandingan.id, matchId))
      .run()
  } else {
    db.update(pertandinganSeni)
      .set({ status, updated_at: stamp })
      .where(eq(pertandinganSeni.id, matchId))
      .run()
  }
}
