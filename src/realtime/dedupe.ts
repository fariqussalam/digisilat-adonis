import {
  LIVE_DEDUPE_TTL_MS,
  type LiveAck,
  type LiveRole,
  type LiveMatchType,
} from '../../shared/realtime'

interface LiveDedupeIdentity {
  matchId: number
  type: LiveMatchType
  role: LiveRole
  judgeNo: number | null
  eventId: string
}

export function liveDedupeKey(identity: LiveDedupeIdentity): string {
  return `${identity.type === 'tanding' ? 'tanding' : 'seni'}:${identity.matchId}:${identity.role}:${identity.judgeNo ?? '-'}:${identity.eventId}`
}

type LiveDedupeEntry =
  | { state: 'pending'; promise: Promise<LiveAck> }
  | { state: 'done'; ack: LiveAck }

interface LiveDedupeReservation {
  readonly key: string
  readonly promise: Promise<LiveAck>
  resolve(ack: LiveAck): void
}

export interface LiveDedupe {
  get(key: string): LiveDedupeEntry | null
  reserve(key: string): LiveDedupeReservation
  size(): number
  clear(): void
}

interface LiveDedupeOptions {
  ttlMs?: number
  now?: () => number
}

interface Entry {
  promise: Promise<LiveAck>
  ack: LiveAck | null
  expiresAt: number
}

export function createLiveDedupe(options: LiveDedupeOptions = {}): LiveDedupe {
  const ttlMs = Math.max(0, options.ttlMs ?? LIVE_DEDUPE_TTL_MS)
  const now = options.now ?? (() => Date.now())
  const entries = new Map<string, Entry>()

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
