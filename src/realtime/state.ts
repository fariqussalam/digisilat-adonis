import type { Db } from '../db/client'
import { readMatchTimer } from '../db/live-repos'
import { getSeniMatchData } from '../service/seni'
import { getTandingMatchData } from '../service/tanding'
import type {
  LiveMatchType,
  LiveRole,
  LiveState,
  LiveTimer,
} from '../../shared/realtime'

export function liveMatchRoom(matchId: number, type: LiveMatchType): string {
  return `${type === 'tanding' ? 'tanding' : 'seni'}:match:${matchId}`
}

export function liveRoleRoom(matchId: number, role: LiveRole, type: LiveMatchType): string {
  return `${liveMatchRoom(matchId, type)}:role:${role}`
}

export function liveTimerMode(type: LiveMatchType): LiveTimer['mode'] {
  return type === 'tanding' ? 'countdown' : 'countup'
}

export function emptyLiveTimer(type: LiveMatchType, now: number = Date.now()): LiveTimer {
  return {
    mode: liveTimerMode(type),
    running: false,
    startedAt: 0,
    durationSeconds: 0,
    updatedAt: new Date(now).toISOString(),
  }
}

function readLiveTimer(
  matchId: number,
  type: LiveMatchType,
  database: Db,
  now: number = Date.now(),
): LiveTimer {
  return readMatchTimer(matchId, type, database) ?? emptyLiveTimer(type, now)
}

async function readLivePayload(
  matchId: number,
  type: LiveMatchType,
  database: Db,
): Promise<unknown> {
  if (type === 'tanding') {
    return getTandingMatchData(matchId, database) as unknown
  }
  return (await getSeniMatchData(matchId, database)) as unknown
}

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

export function liveStateForRole(state: LiveState, role: LiveRole): LiveState {
  if (role !== 'display' || state.type === 'tanding' || !state.payload || typeof state.payload !== 'object') return state
  const payload = state.payload as Record<string, unknown>
  if (payload.skor_akhir) return state
  const { dewanJuri: _privateCards, ...publicPayload } = payload
  return { ...state, payload: publicPayload }
}

export function emitLiveStateByRole(nsp: import('socket.io').Namespace, state: LiveState): void {
  for (const role of ['admin', 'dewan', 'juri', 'timer', 'display'] as const) {
    nsp.to(liveRoleRoom(state.matchId, role, state.type)).emit('state', liveStateForRole(state, role))
  }
}
