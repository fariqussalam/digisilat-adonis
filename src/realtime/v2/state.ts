/**
 * Realtime v2 state helpers — the one place that composes a `state` frame.
 *
 * `payload` is the **existing** v1 payload document rebuilt by the domain
 * composers (`src/domain/payloads/*`), and `timer` is the persisted
 * `match_timer` row, so the v2 layer never re-projects scores or invents a
 * second shape the screens have to understand (docs/REALTIME_V2.md §4).
 */
import type { Db } from '../../db/client'
import { readMatchTimer, readMatchVersion } from '../../db/live-repos'
import { getSeniMatchData } from '../../domain/seni-live'
import { getTandingMatchData } from '../../domain/tanding-live'
import type {
  LiveMatchType,
  LiveRole,
  LiveState,
  LiveTimer,
} from '../../../shared/live-v2'

/** Room every `/live` socket of a match joins. */
export function liveMatchRoom(matchId: number): string {
  return `v2:match:${matchId}`
}

/** Role-scoped room (targeted commands / presence); `dewan` is the usual one. */
export function liveRoleRoom(matchId: number, role: LiveRole): string {
  return `v2:match:${matchId}:role:${role}`
}

/**
 * Tanding counts down, seni performances count up (the legacy screens' timer
 * modes: `easytimer` `countdown:true` for tanding, `countdown:false` for seni).
 */
export function liveTimerMode(type: LiveMatchType): LiveTimer['mode'] {
  return type === 'tanding' ? 'countdown' : 'countup'
}

/**
 * Timer used before the match ever had one persisted. `startedAt: 0` means
 * "not running"; the mode still advertises which clock the screen should show,
 * and `updatedAt` is the epoch ms rendered as ISO so the value is always a
 * timestamp even for the synthetic default.
 */
export function emptyLiveTimer(type: LiveMatchType, now: number = Date.now()): LiveTimer {
  return {
    mode: liveTimerMode(type),
    running: false,
    startedAt: 0,
    durationSeconds: 0,
    updatedAt: new Date(now).toISOString(),
  }
}

/** Persisted timer, or the synthetic default when the match has none yet. */
export function readLiveTimer(
  matchId: number,
  type: LiveMatchType,
  database: Db,
  now: number = Date.now(),
): LiveTimer {
  return readMatchTimer(matchId, type, database) ?? emptyLiveTimer(type, now)
}

/** Existing payload readers; `null` only when the match row disappeared. */
export async function readLivePayload(
  matchId: number,
  type: LiveMatchType,
  database: Db,
): Promise<unknown> {
  if (type === 'tanding') {
    return getTandingMatchData(matchId, database) as unknown
  }
  return (await getSeniMatchData(matchId, database)) as unknown
}

/** Full `state` frame for a match at `version`. */
export async function readLiveState(
  matchId: number,
  type: LiveMatchType,
  version: number,
  database: Db,
  now: number = Date.now(),
): Promise<LiveState> {
  return {
    matchId,
    type,
    version,
    payload: await readLivePayload(matchId, type, database),
    timer: readLiveTimer(matchId, type, database, now),
  }
}

/** Convenience for `sync`: read the current version and compose the frame. */
export async function readCurrentLiveState(
  matchId: number,
  type: LiveMatchType,
  database: Db,
  now: number = Date.now(),
): Promise<LiveState> {
  return readLiveState(matchId, type, readMatchVersion(matchId, type, database), database, now)
}
