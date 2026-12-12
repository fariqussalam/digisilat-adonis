/**
 * In-memory idempotency cache for realtime v2 mutations.
 *
 * Key: `(matchId, role, judgeNo, eventId)` (docs/REALTIME_V2.md §5). A replayed
 * mutation returns the stored ack with `replayed: true` and never re-runs the
 * domain write, so an outbox retry after reconnect cannot double-score.
 *
 * Exactly-once needs **synchronous reservation**, not just a result cache: two
 * identical packets can arrive in one Engine.IO polling payload (same
 * event-loop turn). Both would miss a cache populated only after the mutation's
 * first `await` and both would write. An entry is therefore three-state:
 *
 * - `pending` — a mutation is in flight; its placeholder promise is stored and
 *   every duplicate awaits the same promise (no second domain call);
 * - `done` — the resolved ack; duplicates get it back with `replayed: true`.
 *
 * The placeholder is always resolved (success, semantic error or `INTERNAL`),
 * so waiters can never hang. Pending entries are never TTL-pruned (the write is
 * still running); the 10-minute window starts when the ack is stored, and
 * expired `done` entries are removed on lookup/reservation.
 */
import {
  LIVE_DEDUPE_TTL_MS,
  type LiveAck,
  type LiveRole,
  type LiveMatchType,
} from '../../../shared/live-v2'

/** One idempotency-key component set. `judgeNo` is `null` for non-juror roles. */
export interface LiveDedupeIdentity {
  matchId: number
  type: LiveMatchType
  role: LiveRole
  judgeNo: number | null
  eventId: string
}

/** Stable key string; `-` marks "no judge number". */
export function liveDedupeKey(identity: LiveDedupeIdentity): string {
  return `${identity.type === 'tanding' ? 'tanding' : 'seni'}:${identity.matchId}:${identity.role}:${identity.judgeNo ?? '-'}:${identity.eventId}`
}

/** Lookup result: an in-flight placeholder or the resolved ack. */
export type LiveDedupeEntry =
  | { state: 'pending'; promise: Promise<LiveAck> }
  | { state: 'done'; ack: LiveAck }

/**
 * A synchronized reservation created by {@link LiveDedupe.reserve}. The caller
 * **must** call `resolve(ack)` once the mutation settles (including on failure)
 * so concurrent duplicates waiting on `promise` can return the same ack.
 */
export interface LiveDedupeReservation {
  readonly key: string
  readonly promise: Promise<LiveAck>
  resolve(ack: LiveAck): void
}

export interface LiveDedupe {
  /** Current entry for this key (expired `done` entries are removed), or null. */
  get(key: string): LiveDedupeEntry | null
  /**
   * Insert a `pending` placeholder **synchronously** (no await between `get`
   * returning null and this call) and return its reservation handle.
   */
  reserve(key: string): LiveDedupeReservation
  /** Number of live entries (pending included; diagnostics/tests). */
  size(): number
  clear(): void
}

export interface LiveDedupeOptions {
  ttlMs?: number
  /** Injectable clock (epoch ms). Defaults to `Date.now()`. */
  now?: () => number
}

interface Entry {
  promise: Promise<LiveAck>
  /** Resolved ack; `null` while the mutation is in flight. */
  ack: LiveAck | null
  /** Only meaningful once `ack` is set (window starts at resolution). */
  expiresAt: number
}

/** In-memory cache with reserve/await/replay semantics. */
export function createLiveDedupe(options: LiveDedupeOptions = {}): LiveDedupe {
  const ttlMs = Math.max(0, options.ttlMs ?? LIVE_DEDUPE_TTL_MS)
  const now = options.now ?? (() => Date.now())
  const entries = new Map<string, Entry>()

  /** Drop expired resolved entries; pending ones stay (their write is running). */
  function prune(at: number): void {
    for (const [key, entry] of entries) {
      if (entry.ack !== null && entry.expiresAt <= at) entries.delete(key)
    }
  }

  return {
    get(key) {
      const entry = entries.get(key)
      if (entry === undefined) return null
      if (entry.ack === null) return { state: 'pending', promise: entry.promise }
      if (entry.expiresAt <= now()) {
        entries.delete(key)
        return null
      }
      return { state: 'done', ack: entry.ack }
    },

    reserve(key) {
      const at = now()
      prune(at)

      let release!: (ack: LiveAck) => void
      const promise = new Promise<LiveAck>((resolve) => {
        release = resolve
      })
      const entry: Entry = { promise, ack: null, expiresAt: at + ttlMs }
      entries.set(key, entry)

      let settled = false
      const resolve = (ack: LiveAck): void => {
        if (settled) return
        settled = true
        entry.ack = ack
        // The idempotency window starts when the mutation actually finished.
        entry.expiresAt = now() + ttlMs
        release(ack)
      }

      return { key, promise, resolve }
    },

    size() {
      return entries.size
    },

    clear() {
      entries.clear()
    },
  }
}
