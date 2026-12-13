import type { Namespace } from 'socket.io'
import { db as appDb, type Db } from '../db/client'
import { bumpMatchVersion } from '../db/live-repos'
import { findKategoriSeni, findPertandinganSeni } from '../db/repos'
import { getTipeSeni } from '../service/seni'
import type { LiveMatchType } from '../../shared/realtime'
import { liveMatchRoom, readLiveState, emitLiveStateByRole } from './state'

interface LiveNamespaceBinding {
  nsp: Namespace
  database?: Db
  now: () => number
}

let binding: LiveNamespaceBinding | null = null

export function bindLiveNamespace(next: LiveNamespaceBinding): void {
  binding = next
}

export function unbindLiveNamespace(): void {
  binding = null
}

function resolveWireType(matchId: number, type: LiveMatchType, database: Db): LiveMatchType {
  if (type !== 'seni') return type
  const match = findPertandinganSeni(matchId, database)
  if (match === undefined) return type
  return getTipeSeni(findKategoriSeni(match.kategori_id, database))
}

function emitLiveState(nsp: Namespace, state: Awaited<ReturnType<typeof readLiveState>>): void {
  const room = liveMatchRoom(state.matchId, state.type)
  emitLiveStateByRole(nsp, state)
  nsp.to(room).emit('timer:state', { ...state.timer, matchId: state.matchId })
}

export function broadcastMatchState(matchId: number, type: LiveMatchType): boolean {
  const current = binding
  if (current === null) return false
  try {
    const database = current.database ?? appDb()
    const wireType = resolveWireType(matchId, type, database)
    const version = bumpMatchVersion(matchId, wireType, database)
    void readLiveState(matchId, wireType, version, database, current.now())
      .then((state) => emitLiveState(current.nsp, state))
      .catch((error: unknown) => {
        if (process.env.NODE_ENV === 'development') {
          console.warn('[realtime] out-of-band state broadcast failed:', error)
        }
      })
    return true
  } catch (error) {
    if (process.env.NODE_ENV === 'development') {
      console.warn('[realtime] out-of-band state broadcast failed:', error)
    }
    return false
  }
}
