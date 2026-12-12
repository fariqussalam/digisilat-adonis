import { addRealtimeMatches } from './fixture'
/**
 * Realtime v2 — adversarial chaos + load verification.
 *
 * Everything here runs against a **real** `Bun.serve` + Socket.IO server wired
 * exactly like `src/server.ts` (`createRealtime()`), a **real** seeded SQLite
 * database (own temp file, `importSeedIntoTemp`) and the real
 * `socket.io-client@4.8.4` / `/live` namespace. Nothing about the protocol is
 * mocked: these tests try to break exactly-once, versioning, timer authority
 * and the role boundary the same way a flaky tablet or a hostile LAN client
 * would.
 *
 * Scenarios (docs/REALTIME_V2.md §5–§9):
 *  1. exactly-once when the ack is lost (disconnect after the server applied
 *     the mutation) and the same `eventId` is replayed after reconnect;
 *  2. the same `eventId` delivered concurrently on two sockets, and a replay
 *     that reuses the id with a different payload (original mutation wins);
 *  3. version-gap recovery through `sync({ sinceVersion })` after a missed
 *     state frame;
 *  4. timer authority: a second client sees the running server clock, stop
 *     freezes it, and derived seconds do not drift;
 *  5. 10 concurrent juri sockets × N scores → version delta == accepted
 *     mutations and the payload totals match;
 *  6. the real client outbox (`web/src/lib/live/v2/outbox.ts`) against the real
 *     server across a socket kill / lost ack;
 *  7. role and token boundary (display cannot score, cross-match token is
 *     FORBIDDEN, expired token handshake rejected);
 *  8. light load smoke (10 sockets × 100 score events): correctness only, p95
 *     measured and reported, with a deliberately generous CI bound.
 *
 * §2b is the regression test for a real defect this suite found: two identical
 * `eventId` packets inside one Engine.IO polling payload used to be applied
 * twice, because the dedupe check and the cache store straddled the awaited
 * mutation. Fixed by the synchronous in-flight reservation in
 * `executeMutation` (`src/realtime/v2/dedupe.ts` pending/done entries).
 *
 * Determinism rules: every test picks its own seeded match, resets the status
 * explicitly, and measures version/entry deltas instead of absolute values, so
 * test order and retries cannot make it flaky. No test asserts on wall-clock
 * latency except the load smoke's generous bound.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { io as createClient } from 'socket.io-client'
import { createRealtime, type CreateRealtimeOptions, type Realtime } from '../../src/realtime/index'
import { mintLiveToken } from '../../src/realtime/v2/token'
import {
  readMatchTimer,
  readMatchStatus,
  readMatchVersion,
  setMatchStatus,
} from '../../src/db/live-repos'
import { getTandingMatchData } from '../../src/domain/tanding-live'
import {
  timerSeconds,
  type LiveAck,
  type LiveAckOk,
  type LiveMatchType,
  type LiveRole,
  type LiveState,
  type LiveTimer,
} from '../../shared/live-v2'
import { createOutbox } from '../../web/src/lib/live/v2/outbox'
import { unbindLiveNamespace } from '../../src/realtime/v2/broadcast'
import { importSeedIntoTemp, type TempImport } from '../db/helpers'

/* ------------------------------------------------------------------------- */
/* Client helpers (real socket.io-client, typed loosely like v2-server)      */
/* ------------------------------------------------------------------------- */

type LiveClient = {
  readonly id?: string
  readonly connected: boolean
  on(event: string, listener: (...args: any[]) => void): void
  once(event: string, listener: (...args: any[]) => void): void
  off(event: string, listener?: (...args: any[]) => void): void
  emit(event: string, ...args: any[]): void
  close(): void
}

interface BootedRealtime {
  realtime: Realtime
  server: any
  url: string
  close(): void
}

/** Boot the realtime layer on an ephemeral port (same wiring as src/server.ts). */
function bootRealtime(options: CreateRealtimeOptions = {}): BootedRealtime {
  const realtime = createRealtime(options)
  const server: any = Bun.serve({
    port: 0,
    fetch(req: Request, bunServer: any) {
      const url = new URL(req.url)
      if (url.pathname === '/socket.io/') return realtime.handler.fetch(req, bunServer)
      return new Response('not found', { status: 404 })
    },
    websocket: realtime.handler.websocket,
    idleTimeout: realtime.handler.idleTimeout,
    maxRequestBodySize: realtime.handler.maxRequestBodySize,
  })

  return {
    realtime,
    server,
    url: `http://127.0.0.1:${server.port}`,
    close() {
      server.stop(true)
    },
  }
}

/** Connect a real socket to the `/live` namespace with the given token. */
function connectLive(url: string, token: string): Promise<LiveClient> {
  const socket = createClient(`${url}/live`, {
    auth: { token },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    timeout: 5000,
  }) as unknown as LiveClient

  return new Promise<LiveClient>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.close()
      reject(new Error('live connect timed out'))
    }, 5000)
    socket.once('connect', () => {
      clearTimeout(timer)
      resolve(socket)
    })
    socket.once('connect_error', (error: unknown) => {
      clearTimeout(timer)
      socket.close()
      reject(error instanceof Error ? error : new Error(String(error)))
    })
  })
}

/** Resolve with the first payload of `event` (null when there is no payload). */
function onceEvent<T = unknown>(socket: LiveClient, event: string, timeoutMs = 5000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler)
      reject(new Error(`timed out waiting for '${event}'`))
    }, timeoutMs)
    const handler = (...args: unknown[]) => {
      clearTimeout(timer)
      const value = args.length === 0 ? null : args.length === 1 ? args[0] : args
      resolve(value as T)
    }
    socket.once(event, handler)
  })
}

/** Emit a mutation and resolve with its ack. */
function emitAck(
  socket: LiveClient,
  event: string,
  payload: Record<string, unknown>,
  timeoutMs = 10_000,
): Promise<LiveAck> {
  return new Promise<LiveAck>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`ack timeout for '${event}'`)), timeoutMs)
    socket.emit(event, payload, (result: LiveAck) => {
      clearTimeout(timer)
      resolve(result)
    })
  })
}

function assertOk(ack: LiveAck): asserts ack is LiveAckOk {
  if (!ack.ok) throw new Error(`expected ok ack, got ${ack.code}: ${ack.message}`)
}

function assertError(ack: LiveAck, code: string): void {
  expect(ack.ok).toBe(false)
  if (!ack.ok) expect(ack.code).toBe(code as never)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function liveToken(
  matchId: number,
  type: LiveMatchType,
  role: LiveRole,
  judgeNo?: number,
): string {
  return mintLiveToken({
    matchId,
    type,
    role,
    ...(judgeNo === undefined ? {} : { judgeNo }),
  }).token
}

/* ------------------------------------------------------------------------- */
/* Seeded fixtures (seed/digisilat.seed.sqlite)                              */
/* ------------------------------------------------------------------------- */

/** One dedicated seeded tanding match per scenario, so tests stay independent. */
const LOST_ACK_MATCH = 13
const DUPLICATE_MATCH = 14
const GAP_MATCH = 15
const TIMER_MATCH = 16
const CONCURRENCY_MATCH = 17
const OUTBOX_KILL_MATCH = 19
const OUTBOX_ACK_LOSS_MATCH = 21
const LOAD_MATCH = 18

/** Judge numbers are capped by the token/domain contract (1..5). */
const JUDGE_COUNT = 5

let imported: TempImport
let rt: BootedRealtime

beforeAll(() => {
  imported = importSeedIntoTemp()
  addRealtimeMatches(imported.handle)
  rt = bootRealtime({ database: imported.handle.db })
})

afterAll(() => {
  // `createRealtime()` binds the process-global out-of-band broadcaster; leave
  // no closed namespace behind for suites running in the same process.
  unbindLiveNamespace()
  rt.close()
  imported.close()
})

/* ------------------------------------------------------------------------- */
/* DB/payload probes                                                         */
/* ------------------------------------------------------------------------- */

function version(matchId: number): number {
  return readMatchVersion(matchId, 'tanding', imported.handle.db)
}

function entryCount(matchId: number, judgeNo: number): number {
  const payload = getTandingMatchData(matchId, imported.handle.db) as any
  return (payload?.dewanJuri?.[String(judgeNo)]?.penilaian ?? []).length as number
}

function entryCounts(matchId: number): number[] {
  return Array.from({ length: JUDGE_COUNT }, (_, index) => entryCount(matchId, index + 1))
}

function resetMatch(matchId: number): void {
  setMatchStatus(matchId, 'tanding', 'BELUM_DIMULAI', imported.handle.db)
}

/* ------------------------------------------------------------------------- */
/* 1. Exactly-once across a lost ack + outbox replay                         */
/* ------------------------------------------------------------------------- */

describe('v2 chaos — exactly-once after a lost ack', () => {
  it('replays the same eventId after disconnect: one stored score, replayed:true', async () => {
    resetMatch(LOST_ACK_MATCH)
    const beforeVersion = version(LOST_ACK_MATCH)
    const beforeEntries = entryCount(LOST_ACK_MATCH, 1)
    const payload = {
      matchId: LOST_ACK_MATCH,
      eventId: 'chaos-lost-ack-1',
      round: 1,
      side: 'merah',
      indicator: '+',
      points: 3,
      label: '3',
    }

    const observer = await connectLive(rt.url, liveToken(LOST_ACK_MATCH, 'tanding', 'display'))
    let juri: LiveClient | null = await connectLive(
      rt.url,
      liveToken(LOST_ACK_MATCH, 'tanding', 'juri', 1),
    )
    let replaySocket: LiveClient | null = null
    try {
      // The server applies the mutation, then broadcasts `state`, and only
      // afterwards wires the ack. A transport kill when the frame arrives is
      // therefore exactly "mutation applied, ack never consumed".
      const stateArrived = onceEvent<LiveState>(observer, 'state')
      juri.emit('score:add', payload) // fire-and-forget: the client dies before the ack
      const applied = await stateArrived
      expect(applied.matchId).toBe(LOST_ACK_MATCH)
      expect(applied.version).toBe(beforeVersion + 1)

      juri.close()
      juri = null
      expect(version(LOST_ACK_MATCH)).toBe(beforeVersion + 1)
      expect(entryCount(LOST_ACK_MATCH, 1)).toBe(beforeEntries + 1)

      // Reconnect: the outbox replays the *same* eventId.
      replaySocket = await connectLive(
        rt.url,
        liveToken(LOST_ACK_MATCH, 'tanding', 'juri', 1),
      )
      const replay = await emitAck(replaySocket, 'score:add', payload)
      assertOk(replay)
      expect(replay.replayed).toBe(true)
      expect(replay.version).toBe(beforeVersion + 1)

      // A second replay (the outbox can retry more than once) stays idempotent.
      const secondReplay = await emitAck(replaySocket, 'score:add', payload)
      assertOk(secondReplay)
      expect(secondReplay.replayed).toBe(true)
      expect(secondReplay.version).toBe(beforeVersion + 1)

      // Exactly one mutation landed: one version bump, one stored entry.
      expect(version(LOST_ACK_MATCH)).toBe(beforeVersion + 1)
      expect(entryCount(LOST_ACK_MATCH, 1)).toBe(beforeEntries + 1)
    } finally {
      juri?.close()
      replaySocket?.close()
      observer.close()
    }
  })

  it('a replay with a different payload keeps the first mutation (eventId wins)', async () => {
    resetMatch(LOST_ACK_MATCH)
    const beforeVersion = version(LOST_ACK_MATCH)
    const beforeEntries = entryCount(LOST_ACK_MATCH, 1)
    const socket = await connectLive(rt.url, liveToken(LOST_ACK_MATCH, 'tanding', 'juri', 1))
    try {
      const first = await emitAck(socket, 'score:add', {
        matchId: LOST_ACK_MATCH,
        eventId: 'chaos-payload-swap-1',
        round: 1,
        side: 'merah',
        points: 1,
        label: '1',
      })
      assertOk(first)

      // A buggy client (or an attacker) reuses the id with different values:
      // the server must return the original ack and keep the original entry.
      const swapped = await emitAck(socket, 'score:add', {
        matchId: LOST_ACK_MATCH,
        eventId: 'chaos-payload-swap-1',
        round: 2,
        side: 'biru',
        points: 5,
        label: '5',
      })
      assertOk(swapped)
      expect(swapped.replayed).toBe(true)
      expect(swapped.version).toBe(first.version)
      expect(version(LOST_ACK_MATCH)).toBe(beforeVersion + 1)
      expect(entryCount(LOST_ACK_MATCH, 1)).toBe(beforeEntries + 1)
      const last = (getTandingMatchData(LOST_ACK_MATCH, imported.handle.db) as any).dewanJuri['1']
        .penilaian.at(-1)
      expect(last).toMatchObject({ sudut: 'merah', ronde: 1, nilai: 1, nilaiString: '1' })
    } finally {
      socket.close()
    }
  })
})

/* ------------------------------------------------------------------------- */
/* 2. Duplicate delivery from two sockets, same eventId                      */
/* ------------------------------------------------------------------------- */

describe('v2 chaos — duplicate concurrent delivery', () => {
  it('two sockets delivering the same eventId apply one score; both acks agree', async () => {
    resetMatch(DUPLICATE_MATCH)
    const beforeVersion = version(DUPLICATE_MATCH)
    const beforeEntries = entryCount(DUPLICATE_MATCH, 2)
    const payload = {
      matchId: DUPLICATE_MATCH,
      eventId: 'chaos-duplicate-1',
      round: 2,
      side: 'biru',
      points: 1,
      label: '1',
    }

    // Two tablets for the same judge (same role + judgeNo ⇒ same dedupe key).
    const token = liveToken(DUPLICATE_MATCH, 'tanding', 'juri', 2)
    const socketA = await connectLive(rt.url, token)
    const socketB = await connectLive(rt.url, token)
    try {
      const [ackA, ackB] = await Promise.all([
        emitAck(socketA, 'score:add', payload),
        emitAck(socketB, 'score:add', payload),
      ])
      assertOk(ackA)
      assertOk(ackB)

      // Original + dedupe replay: same version, one score, one bump.
      expect(ackA.version).toBe(ackB.version)
      expect(ackA.version).toBe(beforeVersion + 1)
      const replays = [ackA.replayed, ackB.replayed].filter((flag) => flag === true)
      expect(replays).toHaveLength(1)

      expect(version(DUPLICATE_MATCH)).toBe(beforeVersion + 1)
      expect(entryCount(DUPLICATE_MATCH, 2)).toBe(beforeEntries + 1)
    } finally {
      socketA.close()
      socketB.close()
    }
  })
})

/* ------------------------------------------------------------------------- */
/* 2b. Known defect: duplicate eventIds inside one Engine.IO payload         */
/* ------------------------------------------------------------------------- */

describe('v2 chaos — batched duplicate delivery', () => {
  /**
   * DEFECT found by this suite (reported 2026-12-11; fixed by server-v2 with a
   * synchronous in-flight reservation).
   *
   * `executeMutation()` checks the replay cache at `src/realtime/v2/router.ts:278`
   * and only stores the ack at `:285`, *after* `await run(...)` at `:284`.
   * Engine.IO decodes a polling POST body with a synchronous
   * `for (const packet of packets) this.onPacket(packet)` loop, so two packets
   * carrying the same `eventId` in **one** payload body both pass the check
   * before the first mutation's `await` resumes: the domain write runs twice
   * (`score:add` stores two entries, `score:remove` deletes two). Frame
   * boundaries are a transport detail, so the replay cache — the whole
   * exactly-once guarantee — must not depend on them.
   *
   * The two-socket test above passes only because the two frames are dispatched
   * in separate macrotasks, letting the first handler's microtasks (including
   * the cache store) complete in between.
   *
   * Fixed by the synchronous in-flight reservation (`dedupe.reserve`) in
   * `executeMutation`; kept as the regression test for it.
   */
  it('two identical eventId packets in one Engine.IO payload apply exactly once', async () => {
    resetMatch(LOST_ACK_MATCH)
    const base = `${rt.url}/socket.io/?EIO=4&transport=polling`
    const handshake = await (await fetch(base)).text()
    const sid = /"sid":"([^"]+)"/.exec(handshake)?.[1]
    expect(sid).toBeDefined()
    const sessionUrl = `${base}&sid=${sid!}`

    // Namespace CONNECT (`/live`) with a real signed token, then drain the
    // CONNECT ack + initial presence frame.
    const connectResponse = await fetch(sessionUrl, {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=UTF-8' },
      body: `40/live,${JSON.stringify({ token: liveToken(LOST_ACK_MATCH, 'tanding', 'juri', 1) })}`,
    })
    expect(connectResponse.status).toBe(200)
    await (await fetch(sessionUrl)).text()

    const beforeVersion = version(LOST_ACK_MATCH)
    const beforeEntries = entryCount(LOST_ACK_MATCH, 1)
    const eventPacket = (eventId: string): string =>
      `42/live,${JSON.stringify([
        'score:add',
        { matchId: LOST_ACK_MATCH, eventId, round: 1, side: 'merah', points: 1 },
        7,
      ])}`

    // Two duplicate EVENT packets in a single Engine.IO polling payload (RS).
    const response = await fetch(sessionUrl, {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=UTF-8' },
      body: `${eventPacket('chaos-batched-dup')}\x1e${eventPacket('chaos-batched-dup')}`,
    })
    expect(response.status).toBe(200)

    // Exactly-once, regardless of how the packets were framed.
    expect(version(LOST_ACK_MATCH)).toBe(beforeVersion + 1) // currently +2
    expect(entryCount(LOST_ACK_MATCH, 1)).toBe(beforeEntries + 1) // currently +2
  })
})

/* ------------------------------------------------------------------------- */
/* 3. Version-gap recovery via sync(sinceVersion)                            */
/* ------------------------------------------------------------------------- */

describe('v2 chaos — version gap recovery', () => {
  it('sync({ sinceVersion }) returns the current frame after a missed frame', async () => {
    resetMatch(GAP_MATCH)
    const baselineVersion = version(GAP_MATCH)
    const baselineEntries = entryCount(GAP_MATCH, 3)

    const displayBefore = await connectLive(rt.url, liveToken(GAP_MATCH, 'tanding', 'display'))
    try {
      const initial = await emitAck(displayBefore, 'sync', { matchId: GAP_MATCH })
      assertOk(initial)
      expect(initial.version).toBe(baselineVersion)
      expect(initial.state?.version).toBe(baselineVersion)
    } finally {
      displayBefore.close()
    }

    // While this client is offline, three mutations land (each bumps version).
    const juri = await connectLive(rt.url, liveToken(GAP_MATCH, 'tanding', 'juri', 3))
    try {
      for (let index = 1; index <= 3; index += 1) {
        const ack = await emitAck(juri, 'score:add', {
          matchId: GAP_MATCH,
          eventId: `chaos-gap-${index}`,
          round: index,
          side: index % 2 === 0 ? 'biru' : 'merah',
          points: 1,
        })
        assertOk(ack)
      }
    } finally {
      juri.close()
    }
    expect(version(GAP_MATCH)).toBe(baselineVersion + 3)

    // Reconnect and recover the gap explicitly.
    const displayAfter = await connectLive(rt.url, liveToken(GAP_MATCH, 'tanding', 'display'))
    try {
      const recovery = await emitAck(displayAfter, 'sync', {
        matchId: GAP_MATCH,
        sinceVersion: baselineVersion,
      })
      assertOk(recovery)
      expect(recovery.version).toBe(baselineVersion + 3)
      expect(recovery.state).toBeDefined()
      expect(recovery.state?.version).toBe(baselineVersion + 3)
      expect(recovery.state?.matchId).toBe(GAP_MATCH)
      expect(recovery.state?.payload).toBeDefined()
      expect(recovery.state?.timer).toBeDefined()
      expect(entryCount(GAP_MATCH, 3)).toBe(baselineEntries + 3)

      // …and it keeps accepting later frames once recovered.
      const laterFrame = onceEvent<LiveState>(displayAfter, 'state')
      const scorer = await connectLive(rt.url, liveToken(GAP_MATCH, 'tanding', 'juri', 4))
      try {
        const add = await emitAck(scorer, 'score:add', {
          matchId: GAP_MATCH,
          eventId: 'chaos-gap-after-recovery',
          round: 1,
          side: 'merah',
          points: 2,
        })
        assertOk(add)
        expect(add.version).toBe(baselineVersion + 4)
        const frame = await laterFrame
        expect(frame.version).toBe(baselineVersion + 4)
      } finally {
        scorer.close()
      }
    } finally {
      displayAfter.close()
    }
  })
})

/* ------------------------------------------------------------------------- */
/* 4. Timer authority / drift across clients                                  */
/* ------------------------------------------------------------------------- */

describe('v2 chaos — timer authority and drift', () => {
  it('second client sees the running server clock; stop freezes; no drift > 1s', async () => {
    setMatchStatus(TIMER_MATCH, 'tanding', 'BERJALAN', imported.handle.db)

    const admin = await connectLive(rt.url, liveToken(TIMER_MATCH, 'tanding', 'admin'))
    const clientA = await connectLive(rt.url, liveToken(TIMER_MATCH, 'tanding', 'display'))
    const clientB = await connectLive(rt.url, liveToken(TIMER_MATCH, 'tanding', 'display'))
    try {
      // Start from a known clock: reset + set 300s, then start.
      assertOk(
        await emitAck(admin, 'timer:reset', {
          matchId: TIMER_MATCH,
          eventId: 'chaos-timer-reset',
        }),
      )
      assertOk(
        await emitAck(admin, 'timer:set', {
          matchId: TIMER_MATCH,
          eventId: 'chaos-timer-set',
          seconds: 300,
        }),
      )
      assertOk(
        await emitAck(admin, 'timer:start', {
          matchId: TIMER_MATCH,
          eventId: 'chaos-timer-start',
        }),
      )

      // Both clients read the *server-authoritative* clock.
      const syncA = await emitAck(clientA, 'sync', { matchId: TIMER_MATCH })
      const syncB = await emitAck(clientB, 'sync', { matchId: TIMER_MATCH })
      assertOk(syncA)
      assertOk(syncB)
      const timerA = syncA.state!.timer
      const timerB = syncB.state!.timer
      expect(timerA).toMatchObject({ mode: 'countdown', running: true, durationSeconds: 300 })
      expect(timerA.startedAt).toBeGreaterThan(0)
      expect(timerB.startedAt).toBe(timerA.startedAt)
      expect(timerB.durationSeconds).toBe(timerA.durationSeconds)
      expect(readMatchTimer(TIMER_MATCH, 'tanding', imported.handle.db)).toMatchObject({
        running: true,
        startedAt: timerA.startedAt,
        durationSeconds: 300,
      })

      // Same fixed `now` ⇒ derived seconds must agree within 1s across clients.
      const fixedNow = Date.now()
      const derivedA = timerSeconds(timerA, fixedNow)
      const derivedB = timerSeconds(timerB, fixedNow)
      expect(Math.abs(derivedA - derivedB)).toBeLessThanOrEqual(1)

      // Real elapsed time is reflected for both, from the same anchor.
      await delay(1100)
      const laterNow = Date.now()
      const laterA = await emitAck(clientA, 'sync', { matchId: TIMER_MATCH })
      const laterB = await emitAck(clientB, 'sync', { matchId: TIMER_MATCH })
      assertOk(laterA)
      assertOk(laterB)
      expect(Math.abs(timerSeconds(laterA.state!.timer, laterNow) - timerSeconds(laterB.state!.timer, laterNow))).toBeLessThanOrEqual(1)
      const elapsedTick = derivedA - timerSeconds(laterA.state!.timer, laterNow)
      expect(elapsedTick).toBeGreaterThanOrEqual(1)
      expect(elapsedTick).toBeLessThanOrEqual(2)

      // Stop freezes the remaining seconds server-side; both clients agree.
      assertOk(
        await emitAck(admin, 'timer:stop', {
          matchId: TIMER_MATCH,
          eventId: 'chaos-timer-stop',
        }),
      )
      const frozenA = await emitAck(clientA, 'sync', { matchId: TIMER_MATCH })
      const frozenB = await emitAck(clientB, 'sync', { matchId: TIMER_MATCH })
      assertOk(frozenA)
      assertOk(frozenB)
      const stopTimerA: LiveTimer = frozenA.state!.timer
      const stopTimerB: LiveTimer = frozenB.state!.timer
      expect(stopTimerA.running).toBe(false)
      expect(stopTimerA.startedAt).toBe(0)
      expect(stopTimerB.durationSeconds).toBe(stopTimerA.durationSeconds)
      expect(stopTimerA.durationSeconds).toBeGreaterThanOrEqual(298)
      expect(stopTimerA.durationSeconds).toBeLessThanOrEqual(300)
      expect(readMatchTimer(TIMER_MATCH, 'tanding', imported.handle.db)).toMatchObject({
        running: false,
        startedAt: 0,
        durationSeconds: stopTimerA.durationSeconds,
      })
      // A stopped timer is frozen: fixed-`now` derivation is identical (0 drift).
      expect(
        Math.abs(timerSeconds(stopTimerA, Date.now()) - timerSeconds(stopTimerB, Date.now())),
      ).toBeLessThanOrEqual(1)
    } finally {
      admin.close()
      clientA.close()
      clientB.close()
    }
  }, 15000)
})

/* ------------------------------------------------------------------------- */
/* 5. Concurrency: 10 sockets × N scores                                    */
/* ------------------------------------------------------------------------- */

describe('v2 chaos — concurrent judges', () => {
  it('10 sockets × 10 scores: version delta == accepted mutations, totals match', async () => {
    resetMatch(CONCURRENCY_MATCH)
    const beforeVersion = version(CONCURRENCY_MATCH)
    const beforeCounts = entryCounts(CONCURRENCY_MATCH)
    const scoresPerSocket = 10
    const sockets: LiveClient[] = []

    try {
      for (let index = 0; index < 10; index += 1) {
        const judgeNo = (index % JUDGE_COUNT) + 1
        sockets.push(
          await connectLive(rt.url, liveToken(CONCURRENCY_MATCH, 'tanding', 'juri', judgeNo)),
        )
      }

      // One producer loop per socket (sequential per socket, concurrent across
      // the 10 sockets) — the shape a table full of tablets produces.
      const ackBatches = await Promise.all(
        sockets.map(async (socket, socketIndex) => {
          const acks: LiveAck[] = []
          for (let scoreIndex = 0; scoreIndex < scoresPerSocket; scoreIndex += 1) {
            acks.push(
              await emitAck(socket, 'score:add', {
                matchId: CONCURRENCY_MATCH,
                eventId: `chaos-concurrent-${socketIndex}-${scoreIndex}`,
                round: (scoreIndex % 3) + 1,
                side: scoreIndex % 2 === 0 ? 'merah' : 'biru',
                points: 1,
              }),
            )
          }
          return acks
        }),
      )

      const acks = ackBatches.flat()
      const accepted = acks.filter((ack): ack is LiveAckOk => ack.ok)
      const expectedMutations = sockets.length * scoresPerSocket
      expect(acks).toHaveLength(expectedMutations)
      expect(accepted).toHaveLength(expectedMutations)

      // Every accepted mutation owns a distinct, dense version.
      const versions = accepted.map((ack) => ack.version).sort((left, right) => left - right)
      expect(new Set(versions).size).toBe(expectedMutations)
      expect(versions[0]).toBe(beforeVersion + 1)
      expect(versions[versions.length - 1]).toBe(beforeVersion + expectedMutations)
      expect(version(CONCURRENCY_MATCH)).toBe(beforeVersion + expectedMutations)

      // Payload totals: two sockets per judge × 10 entries each = 20/judge.
      const afterCounts = entryCounts(CONCURRENCY_MATCH)
      const deltas = afterCounts.map((count, index) => count - beforeCounts[index]!)
      expect(deltas).toEqual(Array.from({ length: JUDGE_COUNT }, () => 20))
      expect(deltas.reduce((sum, delta) => sum + delta, 0)).toBe(expectedMutations)
    } finally {
      for (const socket of sockets) socket.close()
    }
  }, 30000)
})

/* ------------------------------------------------------------------------- */
/* 6a. Client outbox vs real server: hard socket kill mid-flight             */
/* ------------------------------------------------------------------------- */

describe('v2 chaos — client outbox against the real server', () => {
  it('hard-kills the socket mid-flight, replays the outbox: exactly one score', async () => {
    resetMatch(OUTBOX_KILL_MATCH)
    const beforeVersion = version(OUTBOX_KILL_MATCH)
    const beforeEntries = entryCount(OUTBOX_KILL_MATCH, 4)
    const failures: string[] = []

    let socket = await connectLive(
      rt.url,
      liveToken(OUTBOX_KILL_MATCH, 'tanding', 'juri', 4),
    )
    const outbox = createOutbox({
      transport: {
        send(event, payload, ack) {
          socket.emit(event, payload, ack)
        },
      },
      onError(failure) {
        failures.push(`${failure.code}: ${failure.message}`)
      },
    })

    try {
      const pending = outbox.enqueue('score:add', {
        matchId: OUTBOX_KILL_MATCH,
        round: 1,
        side: 'merah',
        points: 2,
      })
      // The outbox has just written the packet; the tablet dies before the ack
      // can come back. Whether the server saw it or not, the replay must land
      // exactly once.
      socket.close()
      outbox.pause()
      await delay(150)

      socket = await connectLive(rt.url, liveToken(OUTBOX_KILL_MATCH, 'tanding', 'juri', 4))
      outbox.resume()
      const ack = await pending
      assertOk(ack)
      expect(ack.version).toBe(beforeVersion + 1)
      expect(version(OUTBOX_KILL_MATCH)).toBe(beforeVersion + 1)
      expect(entryCount(OUTBOX_KILL_MATCH, 4)).toBe(beforeEntries + 1)
      expect(outbox.size()).toBe(0)
      expect(failures).toEqual([])
    } finally {
      outbox.dispose()
      socket.close()
    }
  }, 15000)

  /* ----------------------------------------------------------------------- */
  /* 6b. Client outbox vs real server: ack lost after the server committed    */
  /* ----------------------------------------------------------------------- */

  it('loses the ack after the server committed; reconnect replay is replayed:true', async () => {
    resetMatch(OUTBOX_ACK_LOSS_MATCH)
    const beforeVersion = version(OUTBOX_ACK_LOSS_MATCH)
    const beforeEntries = entryCount(OUTBOX_ACK_LOSS_MATCH, 5)
    const failures: string[] = []

    const observer = await connectLive(
      rt.url,
      liveToken(OUTBOX_ACK_LOSS_MATCH, 'tanding', 'display'),
    )
    let socket = await connectLive(
      rt.url,
      liveToken(OUTBOX_ACK_LOSS_MATCH, 'tanding', 'juri', 5),
    )
    // First attempt: fire the packet but deliberately drop the ack callback —
    // the transport-dies-after-send case the outbox exists for.
    let dropAck = true
    const outbox = createOutbox({
      transport: {
        send(event, payload, ack) {
          if (dropAck) {
            dropAck = false
            socket.emit(event, payload)
            return
          }
          socket.emit(event, payload, ack)
        },
      },
      onError(failure) {
        failures.push(`${failure.code}: ${failure.message}`)
      },
    })

    try {
      const pending = outbox.enqueue('score:add', {
        matchId: OUTBOX_ACK_LOSS_MATCH,
        round: 2,
        side: 'biru',
        points: 3,
      })

      // The observer's frame proves the server committed the mutation.
      const applied = await onceEvent<LiveState>(observer, 'state')
      expect(applied.version).toBe(beforeVersion + 1)
      expect(version(OUTBOX_ACK_LOSS_MATCH)).toBe(beforeVersion + 1)
      expect(entryCount(OUTBOX_ACK_LOSS_MATCH, 5)).toBe(beforeEntries + 1)

      outbox.pause()
      socket.close()
      socket = await connectLive(
        rt.url,
        liveToken(OUTBOX_ACK_LOSS_MATCH, 'tanding', 'juri', 5),
      )
      outbox.resume()

      const ack = await pending
      assertOk(ack)
      expect(ack.replayed).toBe(true)
      expect(ack.version).toBe(beforeVersion + 1)
      expect(version(OUTBOX_ACK_LOSS_MATCH)).toBe(beforeVersion + 1)
      expect(entryCount(OUTBOX_ACK_LOSS_MATCH, 5)).toBe(beforeEntries + 1)
      expect(outbox.size()).toBe(0)
      expect(failures).toEqual([])
    } finally {
      outbox.dispose()
      socket.close()
      observer.close()
    }
  }, 15000)
})

/* ------------------------------------------------------------------------- */
/* 7. Role / token boundary                                                   */
/* ------------------------------------------------------------------------- */

describe('v2 chaos — role and token boundary', () => {
  it('display cannot score, a juri token for another match is FORBIDDEN, expired handshake rejected', async () => {
    resetMatch(LOST_ACK_MATCH)
    resetMatch(DUPLICATE_MATCH)

    // (a) Display token: no score write, no version bump.
    const display = await connectLive(rt.url, liveToken(LOST_ACK_MATCH, 'tanding', 'display'))
    try {
      const beforeVersion = version(LOST_ACK_MATCH)
      const beforeEntries = entryCount(LOST_ACK_MATCH, 1)
      const ack = await emitAck(display, 'score:add', {
        matchId: LOST_ACK_MATCH,
        eventId: 'chaos-security-display-score',
        round: 1,
        side: 'merah',
        points: 1,
      })
      assertError(ack, 'FORBIDDEN')
      expect(version(LOST_ACK_MATCH)).toBe(beforeVersion)
      expect(entryCount(LOST_ACK_MATCH, 1)).toBe(beforeEntries)
    } finally {
      display.close()
    }

    // (b) Juri token bound to match A cannot score match B.
    const crossJuri = await connectLive(
      rt.url,
      liveToken(DUPLICATE_MATCH, 'tanding', 'juri', 1),
    )
    try {
      const beforeVersion = version(LOST_ACK_MATCH)
      const beforeEntries = entryCount(LOST_ACK_MATCH, 1)
      const ack = await emitAck(crossJuri, 'score:add', {
        matchId: LOST_ACK_MATCH,
        eventId: 'chaos-security-cross-match',
        round: 1,
        side: 'merah',
        points: 1,
      })
      assertError(ack, 'FORBIDDEN')
      expect(version(LOST_ACK_MATCH)).toBe(beforeVersion)
      expect(entryCount(LOST_ACK_MATCH, 1)).toBe(beforeEntries)

      // Even a sync for the other match is refused.
      const crossSync = await emitAck(crossJuri, 'sync', { matchId: LOST_ACK_MATCH })
      assertError(crossSync, 'FORBIDDEN')
    } finally {
      crossJuri.close()
    }

    // (c) Expired token: handshake rejected before any namespace join.
    const expired = mintLiveToken(
      { matchId: LOST_ACK_MATCH, type: 'tanding', role: 'display' },
      { now: Date.now() - 9 * 60 * 60 * 1000 },
    )
    let handshakeError: Error | null = null
    try {
      await connectLive(rt.url, expired.token)
    } catch (error) {
      handshakeError = error instanceof Error ? error : new Error(String(error))
    }
    expect(handshakeError).not.toBeNull()
    expect(String(handshakeError)).toContain('invalid or expired live token')

    // (d) A scorable match is untouched by every refused attempt.
    expect(readMatchStatus(LOST_ACK_MATCH, 'tanding', imported.handle.db)).toBe('BELUM_DIMULAI')
  })
})

/* ------------------------------------------------------------------------- */
/* 8. Light load smoke                                                       */
/* ------------------------------------------------------------------------- */

describe('v2 chaos — light load smoke', () => {
  it('10 sockets × 100 score events: all acks ok, version delta and totals exact', async () => {
    // The default mutation bucket is deliberately small (20/s burst 40); the
    // load smoke tests throughput/correctness, not rate limiting, so this
    // dedicated server raises the bucket (rate limiting itself is covered by
    // tests/realtime/v2-server).
    const loadRt = bootRealtime({
      database: imported.handle.db,
      live: { rateLimitPerSecond: 1000, rateLimitBurst: 1000 },
    })
    resetMatch(LOAD_MATCH)
    const beforeVersion = version(LOAD_MATCH)
    const beforeCounts = entryCounts(LOAD_MATCH)
    const scoresPerSocket = 100
    const sockets: LiveClient[] = []
    const transportErrors: string[] = []

    try {
      for (let index = 0; index < 10; index += 1) {
        const judgeNo = (index % JUDGE_COUNT) + 1
        const socket = await connectLive(
          loadRt.url,
          liveToken(LOAD_MATCH, 'tanding', 'juri', judgeNo),
        )
        socket.on('error', (error: any) => {
          transportErrors.push(String(error?.code ?? error))
        })
        sockets.push(socket)
      }

      const latencies: number[] = []
      const failures: string[] = []
      const startedAt = performance.now()

      // 100 rounds × 10 parallel mutations: bounded in-flight work, realistic
      // tablet-table concurrency, and every ack is measured individually.
      for (let round = 0; round < scoresPerSocket; round += 1) {
        const acks = await Promise.all(
          sockets.map(async (socket, socketIndex) => {
            const sentAt = performance.now()
            const ack = await emitAck(socket, 'score:add', {
              matchId: LOAD_MATCH,
              eventId: `chaos-load-${socketIndex}-${round}`,
              round: (round % 3) + 1,
              side: socketIndex % 2 === 0 ? 'merah' : 'biru',
              points: 1,
            })
            latencies.push(performance.now() - sentAt)
            return ack
          }),
        )
        for (const ack of acks) {
          if (!ack.ok) failures.push(`${ack.code}: ${ack.message}`)
        }
      }

      const elapsedMs = performance.now() - startedAt
      const sorted = [...latencies].sort((left, right) => left - right)
      const percentile = (p: number): number => {
        const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1))
        return sorted[index]!
      }
      const mean = latencies.reduce((sum, value) => sum + value, 0) / latencies.length
      const totalEvents = sockets.length * scoresPerSocket
      console.log(
        `[v2-chaos] load smoke: ${totalEvents} events / ${sockets.length} sockets in ` +
          `${elapsedMs.toFixed(0)}ms — ack mean ${mean.toFixed(1)}ms, p50 ${percentile(0.5).toFixed(1)}ms, ` +
          `p95 ${percentile(0.95).toFixed(1)}ms, max ${sorted[sorted.length - 1]!.toFixed(1)}ms`,
      )

      expect(failures).toEqual([])
      expect(transportErrors).toEqual([])
      expect(latencies).toHaveLength(totalEvents)
      expect(version(LOAD_MATCH)).toBe(beforeVersion + totalEvents)

      // Two sockets per judge × 100 entries each.
      const afterCounts = entryCounts(LOAD_MATCH)
      const deltas = afterCounts.map((count, index) => count - beforeCounts[index]!)
      expect(deltas).toEqual(Array.from({ length: JUDGE_COUNT }, () => 200))
      expect(deltas.reduce((sum, delta) => sum + delta, 0)).toBe(totalEvents)

      // Generous bound: this is a correctness smoke, not a benchmark. On CI the
      // p95 is normally well under 100 ms; only pathological serialization is
      // allowed to fail it.
      expect(percentile(0.95)).toBeLessThan(2500)
    } finally {
      for (const socket of sockets) socket.close()
      loadRt.close()
    }
  }, 120_000)
})
