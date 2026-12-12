import { addRealtimeMatches } from './fixture'
/**
 * Realtime v2 protocol server tests — a real `Bun.serve` + Socket.IO server
 * (same wiring as `src/server.ts`) and a real seeded SQLite DB, driven by real
 * `socket.io-client@4.8.4` connections to the `/live` namespace.
 *
 * Covers the acceptance set (docs/REALTIME_V2.md §9): sync, score add/remove +
 * version bump, duplicate `eventId` replay (no second score), forbidden
 * role/match, invalid transition, timer persistence + sync, presence, rate
 * limiting (small bucket via `createRealtime` options), seni commands, and the
 * token handshake rejection.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { io as createClient } from 'socket.io-client'
import { createRealtime, type CreateRealtimeOptions, type Realtime } from '../../src/realtime/index'
import { mintLiveToken } from '../../src/realtime/v2/token'
import { readMatchStatus, readMatchTimer, readMatchVersion, setMatchStatus } from '../../src/db/live-repos'
import { findPertandinganSeni } from '../../src/db/repos'
import { getTandingMatchData, pengumumanPemenangBaru } from '../../src/domain/tanding-live'
import { getSeniMatchData } from '../../src/domain/seni-live'
import { mulaiPertandinganSeni } from '../../src/domain/jadwal-seni'
import { broadcastMatchState, unbindLiveNamespace } from '../../src/realtime/v2/broadcast'
import { createLiveDedupe } from '../../src/realtime/v2/dedupe'
import {
  LIVE_NAMESPACE,
  type LiveAck,
  type LiveAckOk,
  type LiveMatchType,
  type LivePresence,
  type LiveRole,
  type LiveState,
  type LiveTimer,
} from '../../shared/live-v2'
import { importSeedIntoTemp, type TempImport } from '../db/helpers'

/* ------------------------------------------------------------------------- */
/* Client helpers (real socket.io-client, typed loosely)                     */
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

function connectLive(
  url: string,
  token: string,
  options: { transports?: Array<'polling' | 'websocket'> } = {},
): Promise<LiveClient> {
  const socket = createClient(`${url}${LIVE_NAMESPACE}`, {
    auth: { token },
    transports: options.transports ?? ['websocket'],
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

function onceEvent<T = unknown>(socket: LiveClient, event: string, timeoutMs = 3000): Promise<T> {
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

async function expectNoEvent(socket: LiveClient, event: string, ms = 250): Promise<void> {
  let seen = false
  const handler = () => {
    seen = true
  }
  socket.on(event, handler)
  try {
    await new Promise((resolve) => setTimeout(resolve, ms))
  } finally {
    socket.off(event, handler)
  }
  if (seen) throw new Error(`unexpected '${event}' event`)
}

/** Resolve with the first `presence` frame matching `predicate` (skips stale ones). */
function waitForPresence(
  socket: LiveClient,
  predicate: (presence: LivePresence) => boolean,
  timeoutMs = 3000,
): Promise<LivePresence> {
  return new Promise<LivePresence>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('presence', handler)
      reject(new Error('timed out waiting for matching presence'))
    }, timeoutMs)
    const handler = (presence: LivePresence) => {
      if (!predicate(presence)) return
      clearTimeout(timer)
      socket.off('presence', handler)
      resolve(presence)
    }
    socket.on('presence', handler)
  })
}

function emitAck(
  socket: LiveClient,
  event: string,
  payload: Record<string, unknown>,
  timeoutMs = 5000,
): Promise<LiveAck> {
  return new Promise<LiveAck>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`ack timeout for '${event}'`)), timeoutMs)
    socket.emit(event, payload, (result: LiveAck) => {
      clearTimeout(timer)
      resolve(result)
    })
  })
}

/** Engine.IO session id of a connected socket.io-client (polling transport). */
function engineSid(socket: LiveClient): string {
  const engine = (socket as any).io?.engine ?? (socket as any).engine
  const sid = engine?.id
  if (typeof sid !== 'string' || sid === '') throw new Error('engine sid unavailable')
  return sid
}

/**
 * One Engine.IO polling payload packet: MESSAGE (4) + Socket.IO EVENT (2) +
 * namespace + ack id + `[event, payload]`, exactly as the client encodes it.
 */
function liveEventPacket(
  event: string,
  payload: Record<string, unknown>,
  ackId: number,
): string {
  return `42${LIVE_NAMESPACE},${ackId}${JSON.stringify([event, payload])}`
}

/**
 * POST several packets in **one** Engine.IO polling payload (the server decodes
 * and dispatches them synchronously in the same event-loop turn).
 */
async function postEnginePayload(
  baseUrl: string,
  sid: string,
  packets: string[],
): Promise<void> {
  const response = await fetch(
    `${baseUrl}/socket.io/?EIO=4&transport=polling&sid=${encodeURIComponent(sid)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=UTF-8' },
      body: packets.join('\x1e'),
    },
  )
  if (!response.ok) throw new Error(`engine payload POST failed: ${response.status}`)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function assertOk(ack: LiveAck): asserts ack is LiveAckOk {
  if (!ack.ok) throw new Error(`expected ok ack, got ${ack.code}: ${ack.message}`)
}

function assertError(ack: LiveAck, code: string): void {
  expect(ack.ok).toBe(false)
  if (!ack.ok) expect(ack.code).toBe(code as never)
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
/* Seeded fixtures                                                           */
/* ------------------------------------------------------------------------- */

// Seeded ids (see seed/digisilat.seed.sqlite): tanding 13/14/15/16/17, seni 4/6.
const SYNC_MATCH = 14
const SCORE_MATCH = 13
const TIMER_MATCH = 15
const FINISHED_MATCH = 20
const FORBIDDEN_MATCH = 16
const LIFECYCLE_MATCH = 17
const SENI_TUNGGAL = 4
const SENI_GANDA = 6
/** Seeded venue 1 pair used by the legacy venue-reset rule test. */
const VENUE_TARGET = 13
const VENUE_RUNNING = 18
/** Seeded BERJALAN seni performance used by the out-of-band broadcast test. */
const BROADCAST_SENI = 5
/** Seeded running tanding match used by the announcement broadcast test. */
const ANNOUNCE_MATCH = 16

function tandingPayload(matchId: number): any {
  return getTandingMatchData(matchId, imported.handle.db)
}

async function seniPayload(matchId: number): Promise<any> {
  return getSeniMatchData(matchId, imported.handle.db)
}

let imported: TempImport
let rt: BootedRealtime

beforeAll(() => {
  imported = importSeedIntoTemp()
  addRealtimeMatches(imported.handle)
  rt = bootRealtime({ database: imported.handle.db })
})

afterAll(() => {
  // The out-of-band broadcast binding is process-global; leave no closed
  // namespace behind for other suites in the same test process.
  unbindLiveNamespace()
  rt.close()
  imported.close()
})

/* ------------------------------------------------------------------------- */
/* sync                                                                      */
/* ------------------------------------------------------------------------- */

describe('v2 sync', () => {
  it('returns the full state frame: version + v1 payload + persisted timer', async () => {
    const socket = await connectLive(rt.url, liveToken(SYNC_MATCH, 'tanding', 'display'))
    try {
      const version = readMatchVersion(SYNC_MATCH, 'tanding', imported.handle.db)
      const ack = await emitAck(socket, 'sync', { matchId: SYNC_MATCH })
      assertOk(ack)

      expect(ack.version).toBe(version)
      expect(ack.state).toMatchObject({
        matchId: SYNC_MATCH,
        type: 'tanding',
        version,
      })
      expect((ack.state!.payload as any).id).toBe(SYNC_MATCH)
      expect(ack.state!.timer).toMatchObject({
        mode: 'countdown',
        running: false,
        startedAt: 0,
        durationSeconds: 0,
      })
    } finally {
      socket.close()
    }
  })

  it('accepts sinceVersion and still returns the authoritative frame', async () => {
    const socket = await connectLive(rt.url, liveToken(SYNC_MATCH, 'tanding', 'dewan'))
    try {
      const ack = await emitAck(socket, 'sync', {
        matchId: SYNC_MATCH,
        sinceVersion: readMatchVersion(SYNC_MATCH, 'tanding', imported.handle.db),
      })
      assertOk(ack)
      expect(ack.state?.matchId).toBe(SYNC_MATCH)
    } finally {
      socket.close()
    }
  })

  it('answers UNKNOWN_MATCH for a token bound to a non-existent match', async () => {
    const socket = await connectLive(rt.url, liveToken(99999, 'tanding', 'display'))
    try {
      const ack = await emitAck(socket, 'sync', { matchId: 99999 })
      assertError(ack, 'UNKNOWN_MATCH')
    } finally {
      socket.close()
    }
  })

  it('refuses to sync a different match than the token binds', async () => {
    const socket = await connectLive(rt.url, liveToken(SYNC_MATCH, 'tanding', 'display'))
    try {
      const ack = await emitAck(socket, 'sync', { matchId: SCORE_MATCH })
      assertError(ack, 'FORBIDDEN')
    } finally {
      socket.close()
    }
  })
})

/* ------------------------------------------------------------------------- */
/* presence                                                                  */
/* ------------------------------------------------------------------------- */

describe('v2 presence', () => {
  it('lists connected roles/judges and updates on join/leave', async () => {
    const admin = await connectLive(rt.url, liveToken(SYNC_MATCH, 'tanding', 'admin'))
    let juri1: LiveClient | null = null
    let juri2: LiveClient | null = null
    try {
      const afterFirstJoin = waitForPresence(admin, (presence) =>
        presence.connected.some((entry) => entry.role === 'juri' && entry.judgeNo === 1),
      )
      juri1 = await connectLive(rt.url, liveToken(SYNC_MATCH, 'tanding', 'juri', 1))
      const first = await afterFirstJoin
      expect(first.matchId).toBe(SYNC_MATCH)
      expect(first.connected).toContainEqual({ role: 'admin' })
      expect(first.connected).toContainEqual({ role: 'juri', judgeNo: 1 })

      const afterSecondJoin = waitForPresence(admin, (presence) =>
        presence.connected.some((entry) => entry.role === 'juri' && entry.judgeNo === 2),
      )
      juri2 = await connectLive(rt.url, liveToken(SYNC_MATCH, 'tanding', 'juri', 2))
      const second = await afterSecondJoin
      expect(
        second.connected.filter((entry) => entry.role === 'juri').map((entry) => entry.judgeNo),
      ).toEqual([1, 2])

      const afterLeave = waitForPresence(
        admin,
        (presence) =>
          presence.connected.some((entry) => entry.role === 'juri' && entry.judgeNo === 2) &&
          !presence.connected.some((entry) => entry.role === 'juri' && entry.judgeNo === 1),
      )
      juri1.close()
      juri1 = null
      const third = await afterLeave
      expect(
        third.connected.filter((entry) => entry.role === 'juri').map((entry) => entry.judgeNo),
      ).toEqual([2])
    } finally {
      juri1?.close()
      juri2?.close()
      admin.close()
    }
  })
})

/* ------------------------------------------------------------------------- */
/* Tanding scoring + dedupe + version                                        */
/* ------------------------------------------------------------------------- */

describe('v2 tanding scoring', () => {
  it('score:add bumps the version, broadcasts state and stores the entry', async () => {
    const juri = await connectLive(rt.url, liveToken(SCORE_MATCH, 'tanding', 'juri', 2))
    const observer = await connectLive(rt.url, liveToken(SCORE_MATCH, 'tanding', 'display'))
    try {
      const beforeVersion = readMatchVersion(SCORE_MATCH, 'tanding', imported.handle.db)
      const beforeEntries = tandingPayload(SCORE_MATCH).dewanJuri['2'].penilaian.length

      const stateEvent = onceEvent<LiveState>(observer, 'state')
      const ack = await emitAck(juri, 'score:add', {
        matchId: SCORE_MATCH,
        eventId: 'v2-score-add-1',
        round: 1,
        side: 'merah',
        indicator: '+',
        points: 3,
        label: '3',
      })
      assertOk(ack)
      expect(ack.version).toBe(beforeVersion + 1)

      const frame = await stateEvent
      expect(frame.version).toBe(beforeVersion + 1)
      expect(frame.matchId).toBe(SCORE_MATCH)

      const payload = tandingPayload(SCORE_MATCH)
      expect(payload.dewanJuri['2'].penilaian.length).toBe(beforeEntries + 1)
      expect(payload.dewanJuri['2'].penilaian.at(-1)).toMatchObject({
        sudut: 'merah',
        ronde: 1,
        indikator: '+',
        nilai: 3,
        // `label` keeps the legacy number|string union ("3" combos stay strings).
        nilaiString: '3',
      })
      expect(readMatchVersion(SCORE_MATCH, 'tanding', imported.handle.db)).toBe(beforeVersion + 1)
    } finally {
      juri.close()
      observer.close()
    }
  })

  it('replays a duplicate eventId: original ack + replayed:true, no second score', async () => {
    const juri = await connectLive(rt.url, liveToken(SCORE_MATCH, 'tanding', 'juri', 2))
    const observer = await connectLive(rt.url, liveToken(SCORE_MATCH, 'tanding', 'display'))
    try {
      const payload = {
        matchId: SCORE_MATCH,
        eventId: 'v2-score-dedupe-1',
        round: 2,
        side: 'biru',
        indicator: '-',
        points: 1,
        label: '1',
      }
      const first = await emitAck(juri, 'score:add', payload)
      assertOk(first)
      const versionAfterFirst = readMatchVersion(SCORE_MATCH, 'tanding', imported.handle.db)
      const entriesAfterFirst = tandingPayload(SCORE_MATCH).dewanJuri['2'].penilaian.length

      // The outbox retry: same eventId, same payload.
      const noBroadcast = expectNoEvent(observer, 'state')
      const replay = await emitAck(juri, 'score:add', payload)
      assertOk(replay)
      expect(replay.replayed).toBe(true)
      expect(replay.version).toBe(versionAfterFirst)
      await noBroadcast

      expect(tandingPayload(SCORE_MATCH).dewanJuri['2'].penilaian.length).toBe(entriesAfterFirst)
      expect(readMatchVersion(SCORE_MATCH, 'tanding', imported.handle.db)).toBe(versionAfterFirst)
    } finally {
      juri.close()
      observer.close()
    }
  })

  it('score:remove removes the last matching entry and bumps the version', async () => {
    const juri = await connectLive(rt.url, liveToken(SCORE_MATCH, 'tanding', 'juri', 2))
    try {
      // Self-contained: add a target entry, then remove exactly that entry.
      const added = await emitAck(juri, 'score:add', {
        matchId: SCORE_MATCH,
        eventId: 'v2-score-remove-target-add',
        round: 3,
        side: 'merah',
        points: 1,
      })
      assertOk(added)
      const beforeRemove = readMatchVersion(SCORE_MATCH, 'tanding', imported.handle.db)
      const beforeEntries = tandingPayload(SCORE_MATCH).dewanJuri['2'].penilaian.length

      const ack = await emitAck(juri, 'score:remove', {
        matchId: SCORE_MATCH,
        eventId: 'v2-score-remove-1',
        round: 3,
        side: 'merah',
      })
      assertOk(ack)
      expect(ack.version).toBe(beforeRemove + 1)
      expect(tandingPayload(SCORE_MATCH).dewanJuri['2'].penilaian.length).toBe(beforeEntries - 1)
    } finally {
      juri.close()
    }
  })

  it('score:remove with nothing to remove is an idempotent ok (no version bump)', async () => {
    const juri = await connectLive(rt.url, liveToken(SCORE_MATCH, 'tanding', 'juri', 2))
    try {
      const before = readMatchVersion(SCORE_MATCH, 'tanding', imported.handle.db)
      const ack = await emitAck(juri, 'score:remove', {
        matchId: SCORE_MATCH,
        eventId: 'v2-score-remove-nothing',
        round: 3,
        side: 'biru',
      })
      assertOk(ack)
      expect(ack.version).toBe(before)
    } finally {
      juri.close()
    }
  })
})

/* ------------------------------------------------------------------------- */
/* Exactly-once under duplicate delivery (same Engine.IO payload)            */
/* ------------------------------------------------------------------------- */

describe('v2 exactly-once duplicate delivery', () => {
  it('applies one score when the same eventId arrives twice back-to-back', async () => {
    const db = imported.handle.db
    // Polling batches synchronous emits into one Engine.IO payload, which is
    // exactly the packet pair that used to double-apply.
    const juri = await connectLive(
      rt.url,
      liveToken(SCORE_MATCH, 'tanding', 'juri', 4),
      { transports: ['polling'] },
    )
    try {
      const beforeVersion = readMatchVersion(SCORE_MATCH, 'tanding', db)
      const beforeEntries = tandingPayload(SCORE_MATCH).dewanJuri['4'].penilaian.length
      const payload = {
        matchId: SCORE_MATCH,
        eventId: 'v2-race-score-add-1',
        round: 1,
        side: 'merah',
        indicator: '+',
        points: 5,
      }

      // No await between the emits: both packets leave in the same tick.
      const [first, second] = await Promise.all([
        emitAck(juri, 'score:add', payload),
        emitAck(juri, 'score:add', payload),
      ])
      assertOk(first)
      assertOk(second)

      expect(first.version).toBe(beforeVersion + 1)
      expect(second.version).toBe(beforeVersion + 1)
      expect([first.replayed === true, second.replayed === true].filter(Boolean)).toHaveLength(1)

      const entries = tandingPayload(SCORE_MATCH).dewanJuri['4'].penilaian
      expect(entries.length).toBe(beforeEntries + 1)
      expect(entries.at(-1)).toMatchObject({ sudut: 'merah', ronde: 1, nilai: 5 })
      expect(readMatchVersion(SCORE_MATCH, 'tanding', db)).toBe(beforeVersion + 1)
    } finally {
      juri.close()
    }
  })

  it('deletes exactly one entry when a duplicate score:remove arrives back-to-back', async () => {
    const db = imported.handle.db
    const juri = await connectLive(
      rt.url,
      liveToken(SCORE_MATCH, 'tanding', 'juri', 4),
      { transports: ['polling'] },
    )
    try {
      // Seed one removable entry for judge 4 at round 2 / biru.
      const seeded = await emitAck(juri, 'score:add', {
        matchId: SCORE_MATCH,
        eventId: 'v2-race-remove-seed',
        round: 2,
        side: 'biru',
        points: 1,
      })
      assertOk(seeded)

      const beforeVersion = readMatchVersion(SCORE_MATCH, 'tanding', db)
      const beforeEntries = tandingPayload(SCORE_MATCH).dewanJuri['4'].penilaian.length
      const payload = {
        matchId: SCORE_MATCH,
        eventId: 'v2-race-score-remove-1',
        round: 2,
        side: 'biru',
      }

      const [first, second] = await Promise.all([
        emitAck(juri, 'score:remove', payload),
        emitAck(juri, 'score:remove', payload),
      ])
      assertOk(first)
      assertOk(second)

      expect(first.version).toBe(beforeVersion + 1)
      expect(second.version).toBe(beforeVersion + 1)
      expect([first.replayed === true, second.replayed === true].filter(Boolean)).toHaveLength(1)
      expect(tandingPayload(SCORE_MATCH).dewanJuri['4'].penilaian.length).toBe(beforeEntries - 1)
      expect(readMatchVersion(SCORE_MATCH, 'tanding', db)).toBe(beforeVersion + 1)
    } finally {
      juri.close()
    }
  })
})

describe('v2 exactly-once under one Engine.IO payload', () => {
  it('applies one score when both duplicate packets arrive in the same payload', async () => {
    const db = imported.handle.db
    const juri = await connectLive(
      rt.url,
      liveToken(SCORE_MATCH, 'tanding', 'juri', 5),
      { transports: ['polling'] },
    )
    try {
      const beforeVersion = readMatchVersion(SCORE_MATCH, 'tanding', db)
      const beforeEntries = tandingPayload(SCORE_MATCH).dewanJuri['5'].penilaian.length
      const payload = {
        matchId: SCORE_MATCH,
        eventId: 'v2-race-raw-add',
        round: 1,
        side: 'biru',
        indicator: '+',
        points: 7,
      }
      const packet = liveEventPacket('score:add', payload, 9001)
      const duplicate = liveEventPacket('score:add', payload, 9002)

      // Both packets in ONE POST body → the server dispatches them in the same
      // event-loop turn (the exact chaos scenario that used to double-apply).
      await postEnginePayload(rt.url, engineSid(juri), [packet, duplicate])
      await delay(100)

      expect(readMatchVersion(SCORE_MATCH, 'tanding', db)).toBe(beforeVersion + 1)
      const entries = tandingPayload(SCORE_MATCH).dewanJuri['5'].penilaian
      expect(entries.length).toBe(beforeEntries + 1)
      expect(entries.at(-1)).toMatchObject({ sudut: 'biru', ronde: 1, nilai: 7 })
    } finally {
      juri.close()
    }
  })

  it('deletes exactly one entry when both score:remove packets arrive together', async () => {
    const db = imported.handle.db
    const juri = await connectLive(
      rt.url,
      liveToken(SCORE_MATCH, 'tanding', 'juri', 5),
      { transports: ['polling'] },
    )
    try {
      // Two matching entries: a double-applied remove would delete both.
      for (const eventId of ['v2-race-raw-remove-seed-a', 'v2-race-raw-remove-seed-b']) {
        const seeded = await emitAck(juri, 'score:add', {
          matchId: SCORE_MATCH,
          eventId,
          round: 2,
          side: 'merah',
          points: 1,
        })
        assertOk(seeded)
      }

      const beforeVersion = readMatchVersion(SCORE_MATCH, 'tanding', db)
      const beforeEntries = tandingPayload(SCORE_MATCH).dewanJuri['5'].penilaian.length
      const payload = {
        matchId: SCORE_MATCH,
        eventId: 'v2-race-raw-remove',
        round: 2,
        side: 'merah',
      }
      const packet = liveEventPacket('score:remove', payload, 9101)
      const duplicate = liveEventPacket('score:remove', payload, 9102)

      await postEnginePayload(rt.url, engineSid(juri), [packet, duplicate])
      await delay(100)

      expect(readMatchVersion(SCORE_MATCH, 'tanding', db)).toBe(beforeVersion + 1)
      expect(tandingPayload(SCORE_MATCH).dewanJuri['5'].penilaian.length).toBe(beforeEntries - 1)
    } finally {
      juri.close()
    }
  })
})

describe('v2 dedupe reservation semantics', () => {
  it('resolves pending waiters with the original ack and keeps it for replays', async () => {
    let clock = 0
    const dedupe = createLiveDedupe({ ttlMs: 1000, now: () => clock })
    const reservation = dedupe.reserve('k')
    const pending = dedupe.get('k')
    expect(pending?.state).toBe('pending')

    // A waiter must not hang even when the mutation fails.
    const failure = { ok: false as const, code: 'INTERNAL' as const, message: 'boom' }
    reservation.resolve(failure)
    if (pending?.state !== 'pending') throw new Error('expected pending entry')
    expect(await pending.promise).toEqual(failure)
    expect(dedupe.get('k')).toEqual({ state: 'done', ack: failure })
  })

  it('prunes resolved entries on TTL but keeps an in-flight placeholder', () => {
    let clock = 0
    const dedupe = createLiveDedupe({ ttlMs: 100, now: () => clock })
    const reservation = dedupe.reserve('done')
    reservation.resolve({ ok: true, version: 1 })

    // A still-running mutation is never pruned, however long it takes.
    dedupe.reserve('pending')
    clock = 10_000
    expect(dedupe.get('pending')?.state).toBe('pending')

    clock = 200
    expect(dedupe.get('done')).toBeNull()
    expect(dedupe.size()).toBe(1)
  })
})

/* ------------------------------------------------------------------------- */
/* Forbidden role / match                                                    */
/* ------------------------------------------------------------------------- */

describe('v2 authorization', () => {
  it('refuses a mutation outside the role rights (display cannot score)', async () => {
    const display = await connectLive(rt.url, liveToken(SCORE_MATCH, 'tanding', 'display'))
    try {
      const ack = await emitAck(display, 'score:add', {
        matchId: SCORE_MATCH,
        eventId: 'v2-forbidden-role',
        round: 1,
        side: 'merah',
        points: 1,
      })
      assertError(ack, 'FORBIDDEN')
    } finally {
      display.close()
    }
  })

  it('refuses a payload for a match other than the token binding', async () => {
    const juri = await connectLive(rt.url, liveToken(SCORE_MATCH, 'tanding', 'juri', 1))
    try {
      const ack = await emitAck(juri, 'score:add', {
        matchId: FORBIDDEN_MATCH,
        eventId: 'v2-forbidden-cross-match',
        round: 1,
        side: 'merah',
        points: 1,
      })
      assertError(ack, 'FORBIDDEN')
    } finally {
      juri.close()
    }
  })

  it('refuses tanding events on a seni match (separate physical tables)', async () => {
    const juri = await connectLive(rt.url, liveToken(SENI_TUNGGAL, 'tunggal', 'juri', 1))
    try {
      const ack = await emitAck(juri, 'score:add', {
        matchId: SENI_TUNGGAL,
        eventId: 'v2-forbidden-kind',
        round: 1,
        side: 'merah',
        points: 1,
      })
      assertError(ack, 'FORBIDDEN')
    } finally {
      juri.close()
    }
  })

  it('refuses the handshake for a tampered or expired token', async () => {
    await expect(connectLive(rt.url, 'not-a-real-token')).rejects.toBeDefined()

    const expired = mintLiveToken(
      { matchId: SYNC_MATCH, type: 'tanding', role: 'display' },
      { now: Date.now() - 9 * 60 * 60 * 1000 },
    )
    await expect(connectLive(rt.url, expired.token)).rejects.toBeDefined()
  })
})

/* ------------------------------------------------------------------------- */
/* Lifecycle state machine                                                   */
/* ------------------------------------------------------------------------- */

describe('v2 lifecycle', () => {
  it('rejects illegal transitions and keeps BERJALAN on a tanding finish (V4)', async () => {
    const dewan = await connectLive(rt.url, liveToken(LIFECYCLE_MATCH, 'tanding', 'dewan'))
    const juri = await connectLive(rt.url, liveToken(LIFECYCLE_MATCH, 'tanding', 'juri', 3))
    try {
      setMatchStatus(LIFECYCLE_MATCH, 'tanding', 'BELUM_DIMULAI', imported.handle.db)
      expect(readMatchStatus(LIFECYCLE_MATCH, 'tanding', imported.handle.db)).toBe('BELUM_DIMULAI')

      // finish from BELUM_DIMULAI is illegal.
      const finishEarly = await emitAck(dewan, 'match:finish', {
        matchId: LIFECYCLE_MATCH,
        eventId: 'v2-lifecycle-finish-early',
        winner: 'merah',
        reason: 'MENANG_ANGKA',
      })
      assertError(finishEarly, 'INVALID_TRANSITION')
      if (!finishEarly.ok) expect(finishEarly.version).toBe(readMatchVersion(LIFECYCLE_MATCH, 'tanding', imported.handle.db))

      // start is legal and bumps the version.
      const beforeStart = readMatchVersion(LIFECYCLE_MATCH, 'tanding', imported.handle.db)
      const start = await emitAck(dewan, 'match:start', {
        matchId: LIFECYCLE_MATCH,
        eventId: 'v2-lifecycle-start',
      })
      assertOk(start)
      expect(start.version).toBe(beforeStart + 1)
      expect(readMatchStatus(LIFECYCLE_MATCH, 'tanding', imported.handle.db)).toBe('BERJALAN')

      // scoring is allowed while running…
      const score = await emitAck(juri, 'score:add', {
        matchId: LIFECYCLE_MATCH,
        eventId: 'v2-lifecycle-score',
        round: 1,
        side: 'merah',
        points: 2,
      })
      assertOk(score)

      // …and finish is legal from BERJALAN.
      const beforeFinish = readMatchVersion(LIFECYCLE_MATCH, 'tanding', imported.handle.db)
      const finish = await emitAck(dewan, 'match:finish', {
        matchId: LIFECYCLE_MATCH,
        eventId: 'v2-lifecycle-finish',
        winner: 'merah',
        reason: 'MENANG_ANGKA',
      })
      assertOk(finish)
      expect(finish.version).toBe(beforeFinish + 1)
      expect(tandingPayload(LIFECYCLE_MATCH).pemenang).toBe('MERAH')

      // Deviation V4 (docs/DEVIATIONS.md): the tanding announcement deliberately
      // leaves the match BERJALAN, because the gelanggang/halaman loaders resolve
      // the running match and SELESAI would 404 the page right after announcing.
      expect(readMatchStatus(LIFECYCLE_MATCH, 'tanding', imported.handle.db)).toBe('BERJALAN')

      // It is still running, so `match:start` on it is an illegal transition.
      const startAfterFinish = await emitAck(dewan, 'match:start', {
        matchId: LIFECYCLE_MATCH,
        eventId: 'v2-lifecycle-start-again',
      })
      assertError(startAfterFinish, 'INVALID_TRANSITION')
    } finally {
      dewan.close()
      juri.close()
    }
  })

  it('starting a second match in the same venue resets + rebroadcasts the first', async () => {
    const db = imported.handle.db
    // Deterministic starting point regardless of test order: 18 running, 13 idle.
    setMatchStatus(VENUE_RUNNING, 'tanding', 'BERJALAN', db)
    setMatchStatus(VENUE_TARGET, 'tanding', 'BELUM_DIMULAI', db)
    const runningVersion = readMatchVersion(VENUE_RUNNING, 'tanding', db)
    const targetVersion = readMatchVersion(VENUE_TARGET, 'tanding', db)

    const observer = await connectLive(rt.url, liveToken(VENUE_RUNNING, 'tanding', 'display'))
    const dewan = await connectLive(rt.url, liveToken(VENUE_TARGET, 'tanding', 'dewan'))
    try {
      const resetFrame = onceEvent<LiveState>(observer, 'state')
      const ack = await emitAck(dewan, 'match:start', {
        matchId: VENUE_TARGET,
        eventId: 'v2-venue-start',
      })
      assertOk(ack)
      expect(ack.version).toBe(targetVersion + 1)
      expect(readMatchStatus(VENUE_TARGET, 'tanding', db)).toBe('BERJALAN')

      // Legacy venue rule: the other running match of the venue is stopped.
      expect(readMatchStatus(VENUE_RUNNING, 'tanding', db)).toBe('BELUM_DIMULAI')
      expect(readMatchVersion(VENUE_RUNNING, 'tanding', db)).toBe(runningVersion + 1)

      // …and its open screen is repainted through a fresh state frame.
      const frame = await resetFrame
      expect(frame.matchId).toBe(VENUE_RUNNING)
      expect(frame.version).toBe(runningVersion + 1)
      expect((frame.payload as any).id).toBe(VENUE_RUNNING)
    } finally {
      observer.close()
      dewan.close()
    }
  })
})

/* ------------------------------------------------------------------------- */
/* Timer                                                                     */
/* ------------------------------------------------------------------------- */

describe('v2 timer', () => {
  it('persists set/start/stop/reset and sync reflects the server clock', async () => {
    const dewan = await connectLive(rt.url, liveToken(TIMER_MATCH, 'tanding', 'dewan'))
    const watcher = await connectLive(rt.url, liveToken(TIMER_MATCH, 'tanding', 'display'))
    try {
      // SET
      const setEvent = onceEvent<LiveTimer & { matchId: number }>(watcher, 'timer:state')
      const setAck = await emitAck(dewan, 'timer:set', {
        matchId: TIMER_MATCH,
        eventId: 'v2-timer-set',
        seconds: 90,
      })
      assertOk(setAck)
      const setState = await setEvent
      expect(setState).toMatchObject({
        matchId: TIMER_MATCH,
        mode: 'countdown',
        running: false,
        startedAt: 0,
        durationSeconds: 90,
      })
      expect(readMatchTimer(TIMER_MATCH, 'tanding', imported.handle.db)).toMatchObject({
        mode: 'countdown',
        running: false,
        startedAt: 0,
        durationSeconds: 90,
      })

      const afterSet = await emitAck(watcher, 'sync', { matchId: TIMER_MATCH })
      assertOk(afterSet)
      expect(afterSet.state!.timer.durationSeconds).toBe(90)
      expect(afterSet.state!.timer.running).toBe(false)

      // START
      const startEvent = onceEvent<LiveTimer & { matchId: number }>(watcher, 'timer:state')
      const startAck = await emitAck(dewan, 'timer:start', {
        matchId: TIMER_MATCH,
        eventId: 'v2-timer-start',
      })
      assertOk(startAck)
      const started = await startEvent
      expect(started.running).toBe(true)
      expect(started.durationSeconds).toBe(90)
      expect(started.startedAt).toBeGreaterThan(0)

      const afterStart = await emitAck(watcher, 'sync', { matchId: TIMER_MATCH })
      assertOk(afterStart)
      expect(afterStart.state!.timer.running).toBe(true)
      expect(afterStart.state!.timer.startedAt).toBe(started.startedAt)

      // STOP — freezes the remaining seconds into durationSeconds.
      const stopEvent = onceEvent<LiveTimer & { matchId: number }>(watcher, 'timer:state')
      const stopAck = await emitAck(dewan, 'timer:stop', {
        matchId: TIMER_MATCH,
        eventId: 'v2-timer-stop',
      })
      assertOk(stopAck)
      const stopped = await stopEvent
      expect(stopped.running).toBe(false)
      expect(stopped.startedAt).toBe(0)
      expect(stopped.durationSeconds).toBeGreaterThanOrEqual(88)
      expect(stopped.durationSeconds).toBeLessThanOrEqual(90)
      expect(readMatchTimer(TIMER_MATCH, 'tanding', imported.handle.db)).toMatchObject({
        running: false,
        startedAt: 0,
        durationSeconds: stopped.durationSeconds,
      })

      // RESET
      const resetEvent = onceEvent<LiveTimer & { matchId: number }>(watcher, 'timer:state')
      const resetAck = await emitAck(dewan, 'timer:reset', {
        matchId: TIMER_MATCH,
        eventId: 'v2-timer-reset',
      })
      assertOk(resetAck)
      expect(await resetEvent).toMatchObject({ running: false, startedAt: 0, durationSeconds: 0 })
      expect(readMatchTimer(TIMER_MATCH, 'tanding', imported.handle.db)?.durationSeconds).toBe(0)
    } finally {
      dewan.close()
      watcher.close()
    }
  })

  it('refuses timer commands on a finished match', async () => {
    // Seeded match 20 is already SELESAI, so this test is order-independent.
    const dewan = await connectLive(rt.url, liveToken(FINISHED_MATCH, 'tanding', 'dewan'))
    try {
      expect(readMatchStatus(FINISHED_MATCH, 'tanding', imported.handle.db)).toBe('SELESAI')
      const ack = await emitAck(dewan, 'timer:start', {
        matchId: FINISHED_MATCH,
        eventId: 'v2-timer-frozen',
      })
      assertError(ack, 'INVALID_TRANSITION')
    } finally {
      dewan.close()
    }
  })
})

/* ------------------------------------------------------------------------- */
/* Seni commands                                                             */
/* ------------------------------------------------------------------------- */

describe('v2 seni commands', () => {
  it('keeps unpublished cards off the display and separates overlapping Tanding IDs', async () => {
    const db = imported.handle.db
    setMatchStatus(4, 'tunggal', 'BELUM_DIMULAI', db)
    const dewan = await connectLive(rt.url, liveToken(4, 'tunggal', 'dewan'))
    const display = await connectLive(rt.url, liveToken(4, 'tunggal', 'display'))
    const tanding = await connectLive(rt.url, liveToken(4, 'tanding', 'display'))
    let unrelatedFrames = 0
    tanding.on('state', () => { unrelatedFrames++ })
    try {
      assertOk(await emitAck(dewan, 'seni:command', { matchId: 4, eventId: 'privacy-start', kind: 'start' }))
      const displaySync = await emitAck(display, 'sync', { matchId: 4 })
      const dewanSync = await emitAck(dewan, 'sync', { matchId: 4 })
      assertOk(displaySync); assertOk(dewanSync)
      expect((displaySync.state!.payload as any).dewanJuri).toBeUndefined()
      expect((dewanSync.state!.payload as any).dewanJuri).toBeDefined()
      expect(unrelatedFrames).toBe(0)
      const nextFrame = onceEvent<LiveState>(display, 'state')
      assertOk(await emitAck(dewan, 'seni:command', { matchId: 4, eventId: 'privacy-publish', kind: 'publish' }))
      expect(((await nextFrame).payload as any).dewanJuri).toBeDefined()
      const after = await emitAck(display, 'sync', { matchId: 4 })
      assertOk(after)
      expect((after.state!.payload as any).skor_akhir.totalNilai).toBe(300)
      expect(unrelatedFrames).toBe(0)
    } finally { dewan.close(); display.close(); tanding.close() }
  })

  it('starts, scores kemantapan and publishes a tunggal match', async () => {
    setMatchStatus(SENI_TUNGGAL, 'tunggal', 'BELUM_DIMULAI', imported.handle.db)
    const dewan = await connectLive(rt.url, liveToken(SENI_TUNGGAL, 'tunggal', 'dewan'))
    const juri = await connectLive(rt.url, liveToken(SENI_TUNGGAL, 'tunggal', 'juri', 1))
    try {
      const start = await emitAck(dewan, 'seni:command', {
        matchId: SENI_TUNGGAL,
        eventId: 'v2-seni-start',
        kind: 'start',
      })
      assertOk(start)
      expect(readMatchStatus(SENI_TUNGGAL, 'tunggal', imported.handle.db)).toBe('BERJALAN')

      const kemantapan = await emitAck(juri, 'seni:command', {
        matchId: SENI_TUNGGAL,
        eventId: 'v2-seni-kemantapan',
        kind: 'kemantapan',
        data: { nomorJuri: 1, nilai: 7 },
      })
      assertOk(kemantapan)
      expect((await seniPayload(SENI_TUNGGAL)).dewanJuri['1'].kemantapan).toBe(7)

      const publish = await emitAck(dewan, 'seni:command', {
        matchId: SENI_TUNGGAL,
        eventId: 'v2-seni-publish',
        kind: 'publish',
      })
      assertOk(publish)
      expect(readMatchStatus(SENI_TUNGGAL, 'tunggal', imported.handle.db)).toBe('SELESAI')
      const published = await seniPayload(SENI_TUNGGAL)
      expect(published.skor_akhir?.totalNilai).toBeGreaterThan(0)

      // Publishing froze the performance.
      const afterPublish = await emitAck(juri, 'seni:command', {
        matchId: SENI_TUNGGAL,
        eventId: 'v2-seni-kemantapan-after-publish',
        kind: 'kemantapan',
        data: { nomorJuri: 1, nilai: 9 },
      })
      assertError(afterPublish, 'INVALID_TRANSITION')
    } finally {
      dewan.close()
      juri.close()
    }
  })

  it('supports the ganda component and hukuman-ganda penalty commands', async () => {
    const dewan = await connectLive(rt.url, liveToken(SENI_GANDA, 'ganda', 'dewan'))
    const juri = await connectLive(rt.url, liveToken(SENI_GANDA, 'ganda', 'juri', 2))
    try {
      const start = await emitAck(dewan, 'seni:command', {
        matchId: SENI_GANDA,
        eventId: 'v2-seni-ganda-start',
        kind: 'start',
      })
      assertOk(start)

      // Seni timers are count-up (`match_timer.mode = countup`), unlike tanding.
      const timerEvent = onceEvent<LiveTimer & { matchId: number }>(dewan, 'timer:state')
      const timerSet = await emitAck(dewan, 'timer:set', {
        matchId: SENI_GANDA,
        eventId: 'v2-seni-ganda-timer-set',
        seconds: 30,
      })
      assertOk(timerSet)
      expect(await timerEvent).toMatchObject({
        matchId: SENI_GANDA,
        mode: 'countup',
        running: false,
        startedAt: 0,
        durationSeconds: 30,
      })
      expect(readMatchTimer(SENI_GANDA, 'ganda', imported.handle.db)).toMatchObject({
        mode: 'countup',
        running: false,
        durationSeconds: 30,
      })

      const component = await emitAck(juri, 'seni:command', {
        matchId: SENI_GANDA,
        eventId: 'v2-seni-ganda-component',
        kind: 'ganda',
        data: { nomorJuri: 2, nilai: 8, kategoriNilai: 'kekompakan' },
      })
      assertOk(component)

      const penalty = await emitAck(juri, 'seni:command', {
        matchId: SENI_GANDA,
        eventId: 'v2-seni-ganda-penalty',
        kind: 'hukuman-ganda',
        data: { nomorJuri: 2, kategori: 'senjata-jatuh' },
      })
      assertOk(penalty)

      const payload = await seniPayload(SENI_GANDA)
      expect(payload.dewanJuri['2'].nilaiKemantapan).toBe(8)
      expect(payload.dewanJuri['2'].nilaiHukuman['senjata-jatuh']).toBe(1)
    } finally {
      dewan.close()
      juri.close()
    }
  })
})

/* ------------------------------------------------------------------------- */
/* Out-of-band HTTP broadcasts                                               */
/* ------------------------------------------------------------------------- */

describe('v2 out-of-band HTTP broadcasts', () => {
  it('broadcasts a seni start/stop mutation to /live screens (HTTP handler path)', async () => {
    const db = imported.handle.db
    const match = findPertandinganSeni(BROADCAST_SENI, db)!
    const display = await connectLive(rt.url, liveToken(BROADCAST_SENI, 'regu', 'display'))
    try {
      // Exactly what SeniController.mulaiPertandingan runs for "stop"
      // (status=BELUM_DIMULAI); the hook is the handler's best-effort follow-up.
      const applied = mulaiPertandinganSeni(
        { id: BROADCAST_SENI, status: 'BELUM_DIMULAI' },
        match.tournament_id,
        db,
      )
      expect(applied).toBe(true)

      const before = readMatchVersion(BROADCAST_SENI, 'tunggal', db)
      const stateEvent = onceEvent<LiveState>(display, 'state')
      const timerEvent = onceEvent<LiveTimer & { matchId: number }>(display, 'timer:state')

      expect(broadcastMatchState(BROADCAST_SENI, 'seni')).toBe(true)

      const state = await stateEvent
      expect(state.matchId).toBe(BROADCAST_SENI)
      expect(state.version).toBe(before + 1)
      // 'seni' (the operator page) resolves to the real discipline for the frame.
      expect(state.type).toBe('regu')
      expect(readMatchStatus(BROADCAST_SENI, 'tunggal', db)).toBe('BELUM_DIMULAI')

      expect((await timerEvent).matchId).toBe(BROADCAST_SENI)
    } finally {
      display.close()
    }
  })

  it('broadcasts a tanding winner announcement and keeps BERJALAN (V4)', async () => {
    const db = imported.handle.db
    setMatchStatus(ANNOUNCE_MATCH, 'tanding', 'BERJALAN', db)
    const display = await connectLive(rt.url, liveToken(ANNOUNCE_MATCH, 'tanding', 'display'))
    try {
      // Exactly what TandingController.pengumumanPemenangBaru runs.
      const result = pengumumanPemenangBaru(
        {
          pertandingan_id: ANNOUNCE_MATCH,
          sudut: 'biru',
          alasan_kemenangan: 'MENANG_TEKNIK',
          url: '/',
        },
        db,
      )
      expect(result.ok).toBe(true)

      const before = readMatchVersion(ANNOUNCE_MATCH, 'tanding', db)
      const stateEvent = onceEvent<LiveState>(display, 'state')
      expect(broadcastMatchState(ANNOUNCE_MATCH, 'tanding')).toBe(true)

      const state = await stateEvent
      expect(state.version).toBe(before + 1)
      expect((state.payload as any).pemenang).toBe('BIRU')

      // V4: the announcement never sets SELESAI.
      expect(readMatchStatus(ANNOUNCE_MATCH, 'tanding', db)).toBe('BERJALAN')
    } finally {
      display.close()
    }
  })

  it('is a safe no-op when no realtime engine is bound', () => {
    unbindLiveNamespace()
    expect(broadcastMatchState(ANNOUNCE_MATCH, 'tanding')).toBe(false)
  })
})

/* ------------------------------------------------------------------------- */
/* Rate limit                                                                */
/* ------------------------------------------------------------------------- */

describe('v2 rate limit', () => {
  it('acks RATE_LIMITED once the per-socket bucket is empty (sync still works)', async () => {
    const limited = bootRealtime({
      database: imported.handle.db,
      live: { rateLimitPerSecond: 0.001, rateLimitBurst: 2 },
    })
    const socket = await connectLive(limited.url, liveToken(FORBIDDEN_MATCH, 'tanding', 'juri', 5))
    try {
      const payload = (eventId: string) => ({
        matchId: FORBIDDEN_MATCH,
        eventId,
        round: 1,
        side: 'biru',
        points: 1,
      })

      const first = await emitAck(socket, 'score:add', payload('v2-rate-1'))
      assertOk(first)
      const second = await emitAck(socket, 'score:add', payload('v2-rate-2'))
      assertOk(second)
      const third = await emitAck(socket, 'score:add', payload('v2-rate-3'))
      assertError(third, 'RATE_LIMITED')

      // sync is a read and is not rate-limited.
      const sync = await emitAck(socket, 'sync', { matchId: FORBIDDEN_MATCH })
      assertOk(sync)
    } finally {
      socket.close()
      limited.close()
    }
  })
})

/* ------------------------------------------------------------------------- */
/* Planned shutdown                                                          */
/* ------------------------------------------------------------------------- */

describe('v2 shutdown notification', () => {
  it('emits server:shutdown to /live sockets', async () => {
    const socket = await connectLive(rt.url, liveToken(SYNC_MATCH, 'tanding', 'display'))
    try {
      const shutdown = onceEvent(socket, 'server:shutdown')
      rt.realtime.shutdown()
      expect(await shutdown).toBeNull()
    } finally {
      socket.close()
    }
  })
})

