/**
 * Realtime v2 out-of-band state broadcast — the bridge for mutations that still
 * arrive over the legacy HTTP forms (seni/tanding `mulai-pertandingan`, the
 * tanding winner announcement). Those handlers write through the same domain
 * services, but the `/live` screens would otherwise stay stale because no
 * socket mutation happened.
 *
 * `createRealtime()` binds the `/live` namespace here; the HTTP handlers call
 * {@link broadcastMatchState} **best-effort after the mutation commits**, before
 * returning their redirect/response. Nothing here may fail a request:
 *
 * - no realtime engine bound (HTTP tests, `realtime: false`) → silent no-op;
 * - any DB/broadcast error is swallowed and logged in development only.
 *
 * The out-of-band call bumps the match version itself (the HTTP path does not)
 * and emits `state` + `timer:state` to `v2:match:<id>`, so every open screen
 * re-renders/repaints exactly like after a socket mutation.
 */
import type { Namespace } from 'socket.io'
import { db as appDb, type Db } from '../../db/client'
import { bumpMatchVersion } from '../../db/live-repos'
import { findKategoriSeni, findPertandinganSeni } from '../../db/repos'
import { getTipeSeni } from '../../domain/seni-live'
import type { LiveMatchType, LiveTimer } from '../../../shared/live-v2'
import { liveMatchRoom, readLiveState, emitLiveStateByRole } from './state'

interface LiveNamespaceBinding {
  /** The `/live` namespace created by `registerLiveNamespace`. */
  nsp: Namespace
  /** Injected DB from `createRealtime` (tests); production falls back to appDb. */
  database?: Db
  /** The same injectable clock the namespace uses. */
  now: () => number
}

let binding: LiveNamespaceBinding | null = null

/** Bind/replace the `/live` namespace used by {@link broadcastMatchState}. */
export function bindLiveNamespace(next: LiveNamespaceBinding): void {
  binding = next
}

/** Detach the binding (no-op broadcasts afterwards). */
export function unbindLiveNamespace(): void {
  binding = null
}

/**
 * Resolve the wire type for a broadcast. The seni HTTP handlers only know
 * `'seni'` (the operator page), but `state.type` must be the discipline
 * (`tunggal`/`ganda`/`regu`) the screens connected with, so it is derived from
 * the match's category exactly like `seni-live.getTipeSeni`.
 */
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

/**
 * Broadcast the current state of a match after an HTTP (or other out-of-band)
 * mutation. Fire-and-forget: returns `true` when a `/live` engine is bound and
 * the synchronous part (version bump) succeeded, `false` otherwise. Callers
 * ignore the result.
 *
 * The frame is read asynchronously after the bump; the emitted payload is still
 * the fresh v1 document + persisted timer.
 */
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
          console.warn('[realtime:v2] out-of-band state broadcast failed:', error)
        }
      })
    return true
  } catch (error) {
    if (process.env.NODE_ENV === 'development') {
      console.warn('[realtime:v2] out-of-band state broadcast failed:', error)
    }
    return false
  }
}

/** Re-export for the `timer:state` payload typing used by callers/tests. */
export type LiveTimerState = LiveTimer & { matchId: number }
