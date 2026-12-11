/**
 * Realtime v2 presence — who is connected to a match right now.
 *
 * A dewan screen needs to know whether all five judge tablets (or only four)
 * are on the match (docs/REALTIME_V2.md §1/§4). Presence is derived from the
 * namespace's live sockets, deduplicated by `(role, judgeNo)` so two tabs of the
 * same judge or three display screens count once, and emitted to the match room
 * whenever a socket joins or leaves.
 */
import type {
  LivePresence,
  LivePresenceEntry,
  LiveRole,
  LiveSocketData,
} from '../../../shared/live-v2'

/** Order roles the way an operator reads them (dewan first, displays last). */
const ROLE_ORDER: readonly LiveRole[] = ['admin', 'dewan', 'juri', 'timer', 'display']

/** Anything with `socket.data` — keeps this module free of the socket.io types. */
export interface PresenceSocket {
  readonly data: Pick<LiveSocketData, 'matchId' | 'role' | 'judgeNo'>
}

function compareEntries(left: LivePresenceEntry, right: LivePresenceEntry): number {
  const roleDelta = ROLE_ORDER.indexOf(left.role) - ROLE_ORDER.indexOf(right.role)
  if (roleDelta !== 0) return roleDelta
  return (left.judgeNo ?? 0) - (right.judgeNo ?? 0)
}

/**
 * Connected roles/judges of one match. Stable order (role, then judge number),
 * no duplicates for the same role+judge pair.
 */
export function collectLivePresence(
  matchId: number,
  sockets: Iterable<PresenceSocket>,
): LivePresence {
  const seen = new Set<string>()
  const connected: LivePresenceEntry[] = []

  for (const socket of sockets) {
    if (socket.data.matchId !== matchId) continue
    const judgeNo = socket.data.judgeNo ?? undefined
    const key = `${socket.data.role}:${judgeNo ?? '-'}`
    if (seen.has(key)) continue
    seen.add(key)
    connected.push(judgeNo === undefined ? { role: socket.data.role } : { role: socket.data.role, judgeNo })
  }

  connected.sort(compareEntries)
  return { matchId, connected }
}
