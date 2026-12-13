/**
 * Realtime v2 mutation outbox — ordered, replay-safe, and deliberately free of
 * React, socket.io and DOM globals so it can be unit-tested with Bun alone.
 *
 * Rules (docs/REALTIME_V2.md §7):
 * - mutations are serialised: at most one in flight, the rest wait in FIFO order;
 * - every entry owns a client-generated `eventId`; retries and reconnect replays
 *   reuse that same id, so the server's 10-minute dedupe returns the original
 *   ack instead of running the mutation twice;
 * - an ack timeout is 4 s, retries back off 250 ms → 2 s (cap), max 8 attempts;
 * - an ack error removes the entry and surfaces it via `onError`; semantic
 *   errors (`INVALID_PAYLOAD`, `FORBIDDEN`, `INVALID_TRANSITION`) are never
 *   retried. (Every `{ ok: false }` is terminal in v2 — the set below documents
 *   the cases the protocol calls out explicitly.)
 * - `pause()` (socket down) keeps pending entries; `resume()` (reconnect)
 *   replays them in order before any newer mutation is sent.
 *
 * There is no persistence: closing the tab drops the in-memory queue, which is
 * the documented v2 scope (docs/REALTIME_V2.md §10).
 */
import type { LiveAck, LiveClientToServerEvents, LiveErrorCode } from '@shared/realtime'

/** How long the outbox waits for an ack before retrying one attempt. */
export const OUTBOX_ACK_TIMEOUT_MS = 4_000

/** First retry delay; doubles per failed attempt. */
export const OUTBOX_RETRY_BASE_MS = 250

/** Backoff cap. */
export const OUTBOX_RETRY_MAX_MS = 2_000

/** Total send attempts for one entry before it is dropped and surfaced. */
export const OUTBOX_MAX_ATTEMPTS = 8

/**
 * Ack errors the protocol says must never be retried. The outbox already treats
 * every ack error as terminal; the set exists so callers can share the rule
 * (e.g. when deciding whether a server `error` event is transient).
 */
export const OUTBOX_NEVER_RETRY_CODES: ReadonlySet<LiveErrorCode> = new Set([
  'INVALID_PAYLOAD',
  'FORBIDDEN',
  'INVALID_TRANSITION',
])

/** Mutation events only — `sync` is a read and never goes through the outbox. */
export type OutboxMutationEvent = Exclude<keyof LiveClientToServerEvents, 'sync'>

/** Payload before the outbox adds `eventId`; every mutation carries `matchId`. */
export type OutboxPayload = Record<string, unknown>

/** Wire emit shape the hook supplies (thin adapter over `socket.emit`). */
export interface OutboxTransport {
  send: (
    event: OutboxMutationEvent,
    payload: OutboxPayload & { eventId: string },
    ack: (result: LiveAck) => void,
  ) => void
}

/** Injectable timers (a fake version keeps the module testable in Bun). */
export interface OutboxScheduler {
  setTimeout: (callback: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
}

export interface OutboxFailure {
  eventId: string
  event: OutboxMutationEvent
  code: LiveErrorCode
  message: string
  attempts: number
}

/** Public, immutable view of a queued (or in-flight) mutation. */
export interface OutboxEntry {
  readonly eventId: string
  readonly event: OutboxMutationEvent
  readonly payload: OutboxPayload
  readonly createdAt: number
  /** 1-based: sends already performed for this entry. */
  readonly attempts: number
  readonly settled: boolean
}

export interface OutboxOptions {
  transport: OutboxTransport
  scheduler?: OutboxScheduler
  clock?: () => number
  /** Defaults to `crypto.randomUUID()` (with a non-crypto fallback). */
  createEventId?: () => string
  /** Called for terminal failures (ack error, retries exhausted, `reject`). */
  onError?: (failure: OutboxFailure) => void
}

export interface Outbox {
  /** Queue one mutation. Resolves when it is acked or terminally dropped. */
  enqueue: (event: OutboxMutationEvent, payload: OutboxPayload) => Promise<LiveAck>
  /** Socket went down: stop sending and keep the current entry for replay. */
  pause: () => void
  /** Socket is back: replay pending entries in order. */
  resume: () => void
  /**
   * Drop the entry with this `eventId` and surface an error (used when the
   * server reports a protocol `error` carrying an `eventId`).
   */
  reject: (eventId: string, code: LiveErrorCode, message: string) => boolean
  /** Snapshot of pending entries, oldest first (in-flight included). */
  pending: () => ReadonlyArray<OutboxEntry>
  size: () => number
  isPaused: () => boolean
  /** Settle everything with a synthetic `INTERNAL` error; safe to call twice. */
  dispose: () => void
}

/** Backoff for the attempt that just failed (1-based). */
export function outboxRetryDelay(attempt: number): number {
  const exponent = Math.max(0, Math.floor(attempt) - 1)
  return Math.min(OUTBOX_RETRY_BASE_MS * 2 ** exponent, OUTBOX_RETRY_MAX_MS)
}

const defaultScheduler: OutboxScheduler = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

function defaultEventId(): string {
  const cryptoApi = globalThis.crypto
  if (cryptoApi !== undefined && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID()
  }
  return `evt-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function internalError(message: string): LiveAck {
  return { ok: false, code: 'INTERNAL', message }
}

interface MutableEntry {
  eventId: string
  event: OutboxMutationEvent
  payload: OutboxPayload
  createdAt: number
  attempts: number
  settled: boolean
}

function snapshot(entry: MutableEntry): OutboxEntry {
  return {
    eventId: entry.eventId,
    event: entry.event,
    payload: entry.payload,
    createdAt: entry.createdAt,
    attempts: entry.attempts,
    settled: entry.settled,
  }
}

/** Create an outbox. All state lives in the closure; no globals are touched. */
export function createOutbox(options: OutboxOptions): Outbox {
  const scheduler = options.scheduler ?? defaultScheduler
  const clock = options.clock ?? (() => Date.now())
  const createEventId = options.createEventId ?? defaultEventId

  let entries: MutableEntry[] = []
  let inFlight: MutableEntry | null = null
  let ackTimer: unknown = null
  let retryTimer: unknown = null
  let paused = false
  let disposed = false
  let pumping = false

  const resolvers = new Map<string, (result: LiveAck) => void>()

  function clearAckTimer(): void {
    if (ackTimer !== null) {
      scheduler.clearTimeout(ackTimer)
      ackTimer = null
    }
  }

  function clearRetryTimer(): void {
    if (retryTimer !== null) {
      scheduler.clearTimeout(retryTimer)
      retryTimer = null
    }
  }

  function settle(entry: MutableEntry, result: LiveAck): void {
    if (entry.settled) return
    entry.settled = true
    if (inFlight === entry) inFlight = null
    clearAckTimer()
    entries = entries.filter((candidate) => candidate !== entry)
    const resolve = resolvers.get(entry.eventId)
    resolvers.delete(entry.eventId)
    resolve?.(result)
  }

  function surface(entry: MutableEntry, result: LiveAck & { ok: false }): void {
    settle(entry, result)
    options.onError?.({
      eventId: entry.eventId,
      event: entry.event,
      code: result.code,
      message: result.message,
      attempts: entry.attempts,
    })
  }

  function scheduleRetry(entry: MutableEntry): void {
    const delay = outboxRetryDelay(entry.attempts)
    retryTimer = scheduler.setTimeout(() => {
      retryTimer = null
      pump()
    }, delay)
  }

  function armAckTimeout(entry: MutableEntry): void {
    ackTimer = scheduler.setTimeout(() => {
      ackTimer = null
      // A late ack from a previous attempt may already have settled the entry.
      if (entry.settled || inFlight !== entry) return
      inFlight = null
      if (entry.attempts >= OUTBOX_MAX_ATTEMPTS) {
        surface(entry, {
          ok: false,
          code: 'INTERNAL',
          message: `outbox: no ack after ${entry.attempts} attempts for ${entry.event}`,
        })
        pump()
        return
      }
      scheduleRetry(entry)
    }, OUTBOX_ACK_TIMEOUT_MS)
  }

  function handleAck(entry: MutableEntry, result: LiveAck): void {
    if (entry.settled) return
    if (result.ok) {
      settle(entry, result)
      pump()
      return
    }
    // Every protocol error is terminal; the named codes are the ones where a
    // retry could actively corrupt a match (double score, wrong role, …).
    surface(entry, result)
    pump()
  }

  function pump(): void {
    if (disposed || paused || pumping) return
    pumping = true
    try {
      while (!disposed && !paused && inFlight === null && entries.length > 0) {
        const entry = entries[0]
        if (entry === undefined) break
        if (entry.settled) {
          entries.shift()
          continue
        }
        inFlight = entry
        entry.attempts += 1
        clearRetryTimer()
        armAckTimeout(entry)
        try {
          options.transport.send(
            entry.event,
            { ...entry.payload, eventId: entry.eventId },
            (result) => handleAck(entry, result),
          )
        } catch (cause) {
          clearAckTimer()
          inFlight = null
          if (entry.settled) continue
          if (entry.attempts >= OUTBOX_MAX_ATTEMPTS) {
            surface(entry, {
              ok: false,
              code: 'INTERNAL',
              message:
                cause instanceof Error
                  ? `outbox: ${cause.message}`
                  : `outbox: transport threw for ${entry.event}`,
            })
            continue
          }
          scheduleRetry(entry)
          break
        }
      }
    } finally {
      pumping = false
    }
  }

  function enqueue(event: OutboxMutationEvent, payload: OutboxPayload): Promise<LiveAck> {
    if (disposed) return Promise.resolve(internalError('outbox: disposed'))
    const entry: MutableEntry = {
      eventId: createEventId(),
      event,
      payload: { ...payload },
      createdAt: clock(),
      attempts: 0,
      settled: false,
    }
    entries.push(entry)
    const promise = new Promise<LiveAck>((resolve) => {
      resolvers.set(entry.eventId, resolve)
    })
    pump()
    return promise
  }

  function pause(): void {
    if (disposed || paused) return
    paused = true
    clearAckTimer()
    clearRetryTimer()
    // Keep the in-flight entry at the head of the queue; `resume()` replays it
    // with the same eventId.
    inFlight = null
  }

  function resume(): void {
    if (disposed) return
    if (!paused) {
      pump()
      return
    }
    paused = false
    clearRetryTimer()
    pump()
  }

  function reject(eventId: string, code: LiveErrorCode, message: string): boolean {
    if (disposed) return false
    const entry = entries.find((candidate) => candidate.eventId === eventId)
    if (entry === undefined || entry.settled) return false
    if (inFlight === entry) {
      clearAckTimer()
      inFlight = null
    }
    surface(entry, { ok: false, code, message })
    pump()
    return true
  }

  function pending(): ReadonlyArray<OutboxEntry> {
    return entries.map(snapshot)
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    clearAckTimer()
    clearRetryTimer()
    inFlight = null
    const remaining = entries
    entries = []
    for (const entry of remaining) {
      entry.settled = true
      resolvers.get(entry.eventId)?.(internalError('outbox: disposed'))
    }
    resolvers.clear()
  }

  return {
    enqueue,
    pause,
    resume,
    reject,
    pending,
    size: () => entries.length,
    isPaused: () => paused,
    dispose,
  }
}
