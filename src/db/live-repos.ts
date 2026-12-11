/**
 * Realtime v2 persistence ports — the only DB access the `/live` namespace
 * needs. Implemented in this file so the protocol layer (`src/realtime/v2/`)
 * never builds SQL itself.
 *
 * `version` lets clients detect gaps; it is bumped once per accepted mutation
 * inside the same transaction as the mutation. `match_timer` keeps the
 * server-authoritative clock across page reloads and process restarts.
 *
 * Conventions (same as `src/db/repos.ts`): rows keep the legacy snake_case
 * columns, every function takes an optional trailing `database` handle (tests
 * and the importer pass a disposable one), and the default is the shared app
 * connection. Callers that mutate more than one row — e.g. score insert +
 * `bumpMatchVersion` — must supply the transaction handle (`transaction()`
 * from `./client`), never the app handle.
 */
import { and, eq, sql } from 'drizzle-orm'
import type { LiveMatchType, LiveTimer } from '../../shared/live-v2'
import type { MatchStatus } from '../../shared/match-state'
import { db as appDb, type Db } from './client'
import { matchTimer, pertandingan, pertandinganSeni } from './schema'
import { nowStamp } from './time'

/**
 * Which physical match table a live match type lives in. The seni operator
 * page (`'seni'`) and the three disciplines (`tunggal`/`ganda`/`regu`) all use
 * `pertandingan_seni`; only tanding has its own table, so the `match_timer`
 * key (`match_type`) is the storage kind, not the wire type.
 */
type MatchStorageType = 'tanding' | 'seni'

function storageType(type: LiveMatchType): MatchStorageType {
  return type === 'tanding' ? 'tanding' : 'seni'
}

function handle(database?: Db): Db {
  return database ?? appDb()
}

/* ------------------------------------------------------------------------- */
/* Version                                                                   */
/* ------------------------------------------------------------------------- */

/** Current match version (0 when the row predates v2 / was never bumped). */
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

/**
 * Atomically increment and return the new version (single `UPDATE … RETURNING`,
 * so it is safe without a surrounding transaction too).
 *
 * Throws when the match row does not exist: silently returning 0 would let the
 * protocol ack a mutation that never landed. Callers validate the match first
 * (`readMatchStatus() === null` → `UNKNOWN_MATCH`) or let the error bubble as
 * `INTERNAL`.
 */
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

/* ------------------------------------------------------------------------- */
/* Timer                                                                     */
/* ------------------------------------------------------------------------- */

/** Persisted timer, or null when the match never had one. */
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

/**
 * Upsert the timer row (`updated_at` is part of the stored value, not stamped
 * here: it is the server clock captured by the timer command). A second write
 * for the same `(match_type, pertandingan_id)` replaces every field.
 */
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

/** Drop the timer row (match reset / regenerate). No-op when absent. */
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

/* ------------------------------------------------------------------------- */
/* Status                                                                    */
/* ------------------------------------------------------------------------- */

/** Current lifecycle status, or null when the match row does not exist. */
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

/**
 * Persist a lifecycle status (realtime v2 state machine writes).
 *
 * The state machine (`shared/match-state.ts`) decides which transitions are
 * legal; this port only writes the result. `updated_at` is stamped like every
 * other repository update. Unknown matches are a silent no-op — validate with
 * `readMatchStatus()` when `UNKNOWN_MATCH` must be reported.
 */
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
