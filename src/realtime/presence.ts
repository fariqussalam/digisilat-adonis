import type {
  LivePresence,
  LivePresenceEntry,
  LiveRole,
  LiveSocketData,
} from '../../shared/realtime'

const ROLE_ORDER: readonly LiveRole[] = ['admin', 'dewan', 'juri', 'timer', 'display']

export interface PresenceSocket {
  readonly data: Pick<LiveSocketData, 'matchId' | 'role' | 'judgeNo'>
}

function compareEntries(left: LivePresenceEntry, right: LivePresenceEntry): number {
  const roleDelta = ROLE_ORDER.indexOf(left.role) - ROLE_ORDER.indexOf(right.role)
  if (roleDelta !== 0) return roleDelta
  return (left.judgeNo ?? 0) - (right.judgeNo ?? 0)
}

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
