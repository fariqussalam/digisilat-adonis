import type { LiveAck, LiveClientToServerEvents, LiveErrorCode } from '@shared/realtime'

const OUTBOX_ACK_TIMEOUT_MS = 4_000

const OUTBOX_RETRY_BASE_MS = 250

const OUTBOX_RETRY_MAX_MS = 2_000

const OUTBOX_MAX_ATTEMPTS = 8

export type OutboxMutationEvent = Exclude<keyof LiveClientToServerEvents, 'sync'>

export type OutboxPayload = Record<string, unknown>

interface OutboxTransport {
  send: (
    event: OutboxMutationEvent,
    payload: OutboxPayload & { eventId: string },
    ack: (result: LiveAck) => void,
  ) => void
}

interface OutboxScheduler {
  setTimeout: (callback: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
}

interface OutboxFailure {
  eventId: string
  event: OutboxMutationEvent
  code: LiveErrorCode
  message: string
  attempts: number
}

interface OutboxEntry {
  readonly eventId: string
  readonly event: OutboxMutationEvent
  readonly payload: OutboxPayload
  readonly createdAt: number
  readonly attempts: number
  readonly settled: boolean
}

interface OutboxOptions {
  transport: OutboxTransport
  scheduler?: OutboxScheduler
  clock?: () => number
  createEventId?: () => string
  onError?: (failure: OutboxFailure) => void
}

export interface Outbox {
  enqueue: (event: OutboxMutationEvent, payload: OutboxPayload) => Promise<LiveAck>
  pause: () => void
  resume: () => void
  reject: (eventId: string, code: LiveErrorCode, message: string) => boolean
  pending: () => ReadonlyArray<OutboxEntry>
  size: () => number
  isPaused: () => boolean
  dispose: () => void
}

function outboxRetryDelay(attempt: number): number {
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
