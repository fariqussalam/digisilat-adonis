/**
 * Realtime v2 outbox — pure Bun unit tests (no DOM, no socket).
 *
 * The outbox owns the exactly-once story: retries and reconnect replays must
 * reuse the same `eventId` so the server's dedupe window returns the original
 * ack. The fake scheduler below lets us drive the 4 s ack timeout and the
 * exponential backoff deterministically.
 */
import { describe, expect, it } from 'bun:test'
import type { LiveAck } from '../../shared/live-v2'
import {
  createOutbox,
  OUTBOX_ACK_TIMEOUT_MS,
  OUTBOX_MAX_ATTEMPTS,
  OUTBOX_RETRY_BASE_MS,
  OUTBOX_RETRY_MAX_MS,
  outboxRetryDelay,
  type OutboxFailure,
  type OutboxPayload,
  type OutboxScheduler,
  type OutboxTransport,
} from '../../web/src/lib/live/v2/outbox'

interface SentFrame {
  event: string
  payload: OutboxPayload & { eventId: string }
  ack: (result: LiveAck) => void
}

interface Harness {
  outbox: ReturnType<typeof createOutbox>
  sent: SentFrame[]
  errors: OutboxFailure[]
  /** Advance the fake clock, firing every timer due in chronological order. */
  advance: (ms: number) => void
  now: () => number
  ack: (result: LiveAck) => void
}

function createHarness(): Harness {
  let now = 0
  let nextTimerId = 1
  const timers = new Map<number, { at: number; run: () => void }>()

  const scheduler: OutboxScheduler = {
    setTimeout: (callback, ms) => {
      const id = nextTimerId
      nextTimerId += 1
      timers.set(id, { at: now + ms, run: callback })
      return id
    },
    clearTimeout: (handle) => {
      if (typeof handle === 'number') timers.delete(handle)
    },
  }

  const advance = (ms: number): void => {
    const target = now + ms
    for (;;) {
      let dueId: number | null = null
      let dueAt = Number.POSITIVE_INFINITY
      for (const [id, timer] of timers) {
        if (timer.at <= target && timer.at < dueAt) {
          dueAt = timer.at
          dueId = id
        }
      }
      if (dueId === null) break
      const timer = timers.get(dueId)
      if (timer === undefined) break
      timers.delete(dueId)
      now = timer.at
      timer.run()
    }
    now = target
  }

  const sent: SentFrame[] = []
  const errors: OutboxFailure[] = []
  const transport: OutboxTransport = {
    send: (event, payload, ack) => {
      sent.push({ event, payload, ack })
    },
  }

  let eventCounter = 0
  const outbox = createOutbox({
    transport,
    scheduler,
    clock: () => now,
    createEventId: () => {
      eventCounter += 1
      return `evt-${eventCounter}`
    },
    onError: (failure) => errors.push(failure),
  })

  return {
    outbox,
    sent,
    errors,
    advance,
    now: () => now,
    ack: (result) => {
      const frame = sent[sent.length - 1]
      if (frame !== undefined) frame.ack(result)
    },
  }
}

const ok = (version: number): LiveAck => ({ ok: true, version })

describe('v2 outbox ordering', () => {
  it('sends one mutation at a time, FIFO, and attaches a stable eventId', async () => {
    const h = createHarness()
    const first = h.outbox.enqueue('score:add', {
      matchId: 13,
      round: 1,
      side: 'merah',
      points: 3,
    })
    const second = h.outbox.enqueue('round:set', { matchId: 13, round: 2 })

    expect(h.sent).toHaveLength(1)
    expect(h.sent[0]?.event).toBe('score:add')
    expect(h.sent[0]?.payload.eventId).toBe('evt-1')
    expect(h.sent[0]?.payload.matchId).toBe(13)
    expect(h.outbox.size()).toBe(2)

    h.sent[0]?.ack(ok(1))
    await expect(first).resolves.toEqual({ ok: true, version: 1 })

    expect(h.sent).toHaveLength(2)
    expect(h.sent[1]?.event).toBe('round:set')
    expect(h.sent[1]?.payload.eventId).toBe('evt-2')
    h.sent[1]?.ack(ok(2))
    await expect(second).resolves.toEqual({ ok: true, version: 2 })

    expect(h.outbox.size()).toBe(0)
    expect(h.outbox.pending()).toEqual([])
  })

  it('does not send newer mutations while one is in flight', async () => {
    const h = createHarness()
    void h.outbox.enqueue('score:add', { matchId: 1, round: 1, side: 'merah', points: 1 })
    void h.outbox.enqueue('score:add', { matchId: 1, round: 1, side: 'biru', points: 2 })
    expect(h.sent).toHaveLength(1)
    h.advance(OUTBOX_ACK_TIMEOUT_MS - 1)
    expect(h.sent).toHaveLength(1)
  })
})

describe('v2 outbox retry', () => {
  it('retries after the ack timeout with exponential backoff and the same eventId', async () => {
    const h = createHarness()
    const result = h.outbox.enqueue('score:add', { matchId: 13, round: 1, side: 'biru', points: 3 })
    expect(h.sent).toHaveLength(1)
    const eventId = h.sent[0]?.payload.eventId

    // No ack for 4 s -> first retry is scheduled 250 ms later.
    h.advance(OUTBOX_ACK_TIMEOUT_MS)
    expect(h.sent).toHaveLength(1)
    h.advance(OUTBOX_RETRY_BASE_MS - 1)
    expect(h.sent).toHaveLength(1)
    h.advance(1)
    expect(h.sent).toHaveLength(2)
    expect(h.sent[1]?.payload.eventId).toBe(eventId)

    // Second failure backs off 500 ms, not 250 ms.
    h.advance(OUTBOX_ACK_TIMEOUT_MS)
    h.advance(OUTBOX_RETRY_BASE_MS * 2 - 1)
    expect(h.sent).toHaveLength(2)
    h.advance(1)
    expect(h.sent).toHaveLength(3)
    expect(h.sent[2]?.payload.eventId).toBe(eventId)

    h.sent[2]?.ack(ok(4))
    await expect(result).resolves.toEqual({ ok: true, version: 4 })
    expect(h.outbox.pending()).toEqual([])
  })

  it('caps the backoff at 2 s and gives up after 8 attempts', async () => {
    expect(outboxRetryDelay(1)).toBe(OUTBOX_RETRY_BASE_MS)
    expect(outboxRetryDelay(4)).toBe(OUTBOX_RETRY_MAX_MS)
    expect(outboxRetryDelay(99)).toBe(OUTBOX_RETRY_MAX_MS)

    const h = createHarness()
    const result = h.outbox.enqueue('timer:start', { matchId: 13 })
    // Attempts 1..7 time out and retry; attempt 8 timeouts without a retry.
    for (let attempt = 1; attempt < OUTBOX_MAX_ATTEMPTS; attempt += 1) {
      h.advance(OUTBOX_ACK_TIMEOUT_MS)
      h.advance(outboxRetryDelay(attempt))
    }
    expect(h.sent).toHaveLength(OUTBOX_MAX_ATTEMPTS)
    h.advance(OUTBOX_ACK_TIMEOUT_MS)

    const settled = await result
    expect(settled.ok).toBe(false)
    if (!settled.ok) expect(settled.code).toBe('INTERNAL')
    expect(h.errors).toHaveLength(1)
    expect(h.errors[0]?.attempts).toBe(OUTBOX_MAX_ATTEMPTS)
    expect(h.outbox.size()).toBe(0)
  })
})

describe('v2 outbox ack errors', () => {
  it('drops an errored entry, surfaces it, and moves on to the next one', async () => {
    const h = createHarness()
    const denied = h.outbox.enqueue('score:add', {
      matchId: 13,
      round: 1,
      side: 'merah',
      points: 3,
    })
    void h.outbox.enqueue('round:set', { matchId: 13, round: 2 })

    h.sent[0]?.ack({ ok: false, code: 'FORBIDDEN', message: 'role cannot score' })
    await expect(denied).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' })

    expect(h.errors).toHaveLength(1)
    expect(h.errors[0]?.eventId).toBe('evt-1')
    expect(h.errors[0]?.code).toBe('FORBIDDEN')
    // The next entry was sent; the errored one is never retried.
    expect(h.sent).toHaveLength(2)
    expect(h.sent[1]?.event).toBe('round:set')

    h.advance(60_000)
    const retried = h.sent.filter((frame) => frame.payload.eventId === 'evt-1')
    expect(retried).toHaveLength(1)
  })

  it('never retries INVALID_PAYLOAD, FORBIDDEN or INVALID_TRANSITION', async () => {
    const codes = ['INVALID_PAYLOAD', 'FORBIDDEN', 'INVALID_TRANSITION'] as const
    for (const code of codes) {
      const h = createHarness()
      const pending = h.outbox.enqueue('score:add', {
        matchId: 13,
        round: 1,
        side: 'merah',
        points: 3,
      })
      h.sent[0]?.ack({ ok: false, code, message: `rejected: ${code}` })
      const result = await pending
      expect(result.ok).toBe(false)
      h.advance(OUTBOX_ACK_TIMEOUT_MS * 3)
      expect(h.sent).toHaveLength(1)
      expect(h.errors[0]?.code).toBe(code)
    }
  })

  it('reject(eventId) drops an entry a server error named', async () => {
    const h = createHarness()
    const pending = h.outbox.enqueue('score:add', {
      matchId: 13,
      round: 1,
      side: 'merah',
      points: 3,
    })
    expect(h.outbox.reject('evt-1', 'RATE_LIMITED', 'too fast')).toBe(true)
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'RATE_LIMITED' })
    expect(h.outbox.reject('evt-1', 'RATE_LIMITED', 'again')).toBe(false)
    expect(h.errors).toHaveLength(1)
    expect(h.outbox.size()).toBe(0)
  })
})

describe('v2 outbox reconnect replay', () => {
  it('replays the paused head first, in order, reusing eventIds', async () => {
    const h = createHarness()
    const first = h.outbox.enqueue('score:add', { matchId: 13, round: 1, side: 'merah', points: 1 })
    const second = h.outbox.enqueue('round:set', { matchId: 13, round: 3 })
    expect(h.sent).toHaveLength(1)

    // Socket drops before the first ack arrives.
    h.outbox.pause()
    const third = h.outbox.enqueue('timer:start', { matchId: 13 })
    h.advance(60_000)
    expect(h.sent).toHaveLength(1)
    expect(h.outbox.size()).toBe(3)

    // Reconnect replays the paused mutation immediately, same eventId.
    h.outbox.resume()
    expect(h.sent).toHaveLength(2)
    expect(h.sent[1]?.event).toBe('score:add')
    expect(h.sent[1]?.payload.eventId).toBe('evt-1')

    h.sent[1]?.ack(ok(5))
    await expect(first).resolves.toEqual({ ok: true, version: 5 })
    expect(h.sent).toHaveLength(3)
    expect(h.sent[2]?.event).toBe('round:set')

    h.sent[2]?.ack(ok(6))
    await expect(second).resolves.toEqual({ ok: true, version: 6 })
    expect(h.sent).toHaveLength(4)
    expect(h.sent[3]?.event).toBe('timer:start')
    h.sent[3]?.ack(ok(7))
    await expect(third).resolves.toEqual({ ok: true, version: 7 })
  })

  it('treats a late ack from before the pause as the ack', async () => {
    const h = createHarness()
    const pending = h.outbox.enqueue('score:add', {
      matchId: 13,
      round: 1,
      side: 'merah',
      points: 1,
    })
    const firstFrame = h.sent[0]
    h.outbox.pause()
    h.outbox.resume()
    // The original attempt's ack finally arrives after the replay was sent.
    firstFrame?.ack(ok(9))
    await expect(pending).resolves.toEqual({ ok: true, version: 9 })
    expect(h.outbox.size()).toBe(0)
  })

  it('queues new mutations behind pending ones while paused', async () => {
    const h = createHarness()
    h.outbox.pause()
    void h.outbox.enqueue('score:add', { matchId: 13, round: 1, side: 'merah', points: 1 })
    void h.outbox.enqueue('round:set', { matchId: 13, round: 2 })
    expect(h.sent).toHaveLength(0)
    expect(h.outbox.pending().map((entry) => entry.event)).toEqual(['score:add', 'round:set'])

    h.outbox.resume()
    expect(h.sent).toHaveLength(1)
    expect(h.sent[0]?.event).toBe('score:add')
  })

  it('settles pending promises with an error when disposed', async () => {
    const h = createHarness()
    h.outbox.pause()
    const pending = h.outbox.enqueue('score:add', {
      matchId: 13,
      round: 1,
      side: 'merah',
      points: 1,
    })
    h.outbox.dispose()
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'INTERNAL' })
    expect(h.outbox.size()).toBe(0)
    await expect(
      h.outbox.enqueue('score:add', { matchId: 13, round: 1, side: 'merah', points: 1 }),
    ).resolves.toMatchObject({ ok: false, code: 'INTERNAL' })
  })
})
