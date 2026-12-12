/**
 * Realtime v2 — the `/live` Socket.IO namespace.
 *
 * One connection = one signed capability (match + type + role + judgeNo). Every
 * mutation is checked against `LIVE_ROLE_RIGHTS`, the token's match binding and
 * the lifecycle state machine, deduped by `(matchId, role, judgeNo, eventId)`,
 * rate-limited per socket, then delegated to the **same domain services the v1
 * screens use** (`src/domain/tanding-live.ts`, `src/domain/seni-live.ts`).
 * The payload of every `state` frame is the frozen v1 document rebuilt by
 * `getTandingMatchData` / `getSeniMatchData`; this layer never re-projects
 * scores (docs/REALTIME_V2.md §4).
 *
 * Wire contract: `shared/live-v2.ts` (authoritative — no extra required fields,
 * no renamed acks). Lifecycle: `shared/match-state.ts`. Persistence:
 * `src/db/live-repos.ts`.
 *
 * Rooms:
 * - `v2:match:<id>` — every `/live` socket of the match (state/timer broadcasts);
 * - `v2:match:<id>:role:<role>` — role-scoped room for targeted commands.
 *
 * v1 (`<type>-<id>` rooms, `src/realtime/handlers.ts`) is a different namespace
 * and keeps working byte-identically.
 */
import type { Namespace, Server, Socket } from 'socket.io'
import { z } from 'zod'
import { db as appDb, type Db } from '../../db/client'
import {
  bumpMatchVersion,
  readMatchStatus,
  readMatchTimer,
  readMatchVersion,
  setMatchStatus,
  writeMatchTimer,
} from '../../db/live-repos'
import { findPertandingan, listPertandingan } from '../../db/repos'
import {
  hapusSkor,
  inputSkor,
  kontrolRonde,
  mulaiPertandingan,
  pengumumanPemenangBaru,
} from '../../domain/tanding-live'
import {
  hapusSkorHukuman,
  hapusSkorHukumanGanda,
  initialiseSeniMatch,
  inputSkorGanda,
  inputSkorHukuman,
  inputSkorHukumanGanda,
  inputSkorKemantapan,
  inputSkorPengurangan,
  seniPengumumanSkor,
  setDiskualifikasi,
} from '../../domain/seni-live'
import { canRunTimer, canScore, transitionMatch } from '../../../shared/match-state'
import {
  LIVE_DEDUPE_TTL_MS,
  LIVE_JUDGE_EVENTS,
  LIVE_NAMESPACE,
  LIVE_RATE_BURST,
  LIVE_RATE_PER_SECOND,
  LIVE_ROLE_RIGHTS,
  liveMatchFinishPayloadSchema,
  liveMatchStartPayloadSchema,
  liveRoundSetPayloadSchema,
  liveScoreAddPayloadSchema,
  liveScoreRemovePayloadSchema,
  liveSeniCommandPayloadSchema,
  liveSyncPayloadSchema,
  liveTimerCommandPayloadSchema,
  liveTimerSetPayloadSchema,
  timerSeconds,
  type LiveAck,
  type LiveAckError,
  type LiveClientToServerEvents,
  type LiveErrorCode,
  type LiveMatchType,
  type LiveMatchFinishPayload,
  type LiveMatchStartPayload,
  type LiveRoundSetPayload,
  type LiveScoreAddPayload,
  type LiveScoreRemovePayload,
  type LiveSeniCommandPayload,
  type LiveServerToClientEvents,
  type LiveSocketData,
  type LiveSyncPayload,
  type LiveTimer,
  type LiveTimerCommandPayload,
  type LiveTimerSetPayload,
} from '../../../shared/live-v2'
import { bindLiveNamespace } from './broadcast'
import { createLiveDedupe, liveDedupeKey, type LiveDedupe } from './dedupe'
import { collectLivePresence, type PresenceSocket } from './presence'
import { createLiveTokenBucket, type LiveTokenBucket } from './rate-limit'
import { emptyLiveTimer, liveMatchRoom, liveRoleRoom, liveTimerMode, readLiveState, liveStateForRole, emitLiveStateByRole } from './state'
import { verifyLiveToken } from './token'

/** No inter-server (adapter) events in v2 (single process by contract). */
interface LiveInterServerEvents {
  [event: string]: never
}

type LiveNamespace = Namespace<
  LiveClientToServerEvents,
  LiveServerToClientEvents,
  LiveInterServerEvents,
  LiveSocketData
>

type LiveSocket = Socket<
  LiveClientToServerEvents,
  LiveServerToClientEvents,
  LiveInterServerEvents,
  LiveSocketData
>

/** Everything except `sync` (the read) is a deduped mutation. */
type MutationEvent = Exclude<keyof LiveClientToServerEvents, 'sync'>

interface MutationPayload {
  matchId: number
  eventId: string
}

export interface LiveV2Options {
  /**
   * Database handle for the protocol layer (tests inject a disposable seeded
   * DB; production leaves it undefined and the shared app connection is used).
   */
  database?: Db
  /** Mutations per second per socket; defaults to `LIVE_RATE_PER_SECOND`. */
  rateLimitPerSecond?: number
  /** Burst capacity per socket; defaults to `LIVE_RATE_BURST`. */
  rateLimitBurst?: number
  /** Idempotency window; defaults to `LIVE_DEDUPE_TTL_MS` (10 min). */
  dedupeTtlMs?: number
  /** Injectable clock (epoch ms). Defaults to `Date.now()`. */
  now?: () => number
}

/** Handle returned to `createRealtime` for planned-shutdown notification. */
export interface LiveNamespaceHandle {
  /** Emit `server:shutdown` to every `/live` socket (no close). */
  shutdown(): void
}

/** One socket's event context (bucket and identity are per connection). */
interface EventContext {
  nsp: LiveNamespace
  socket: LiveSocket
  database: () => Db
  now: () => number
  dedupe: LiveDedupe
  bucket: LiveTokenBucket
}

/**
 * A domain service refused the mutation without throwing (legacy returns
 * `null`/`false` on invalid input). The surrounding transaction is rolled back
 * and the caller acks `INVALID_PAYLOAD`.
 */
class DomainRejection extends Error {
  readonly code: LiveErrorCode

  constructor(message: string, code: LiveErrorCode = 'INVALID_PAYLOAD') {
    super(message)
    this.name = 'DomainRejection'
    this.code = code
  }
}

/* ------------------------------------------------------------------------- */
/* Small ack/validation helpers                                              */
/* ------------------------------------------------------------------------- */

function ackError(code: LiveErrorCode, message: string, version?: number): LiveAckError {
  return version === undefined ? { ok: false, code, message } : { ok: false, code, message, version }
}

/** Duplicate delivery marker: success acks get `replayed: true`, errors as-is. */
function asReplay(ack: LiveAck): LiveAck {
  return ack.ok ? { ...ack, replayed: true } : ack
}

function ackOf(value: unknown): (ack: LiveAck) => void {
  return typeof value === 'function' ? (value as (ack: LiveAck) => void) : () => {}
}

/** First zod issue rendered compactly into the ack message. */
function describeIssues(error: z.ZodError): string {
  const issue = error.issues[0]
  if (issue === undefined) return 'invalid payload'
  const path = issue.path.length > 0 ? issue.path.join('.') : 'payload'
  return `${path}: ${issue.message}`
}

function toInteger(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.trunc(value) : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? Math.trunc(parsed) : null
  }
  return null
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function timerStamp(now: number): string {
  return new Date(now).toISOString()
}

/* ------------------------------------------------------------------------- */
/* Broadcast helpers                                                         */
/* ------------------------------------------------------------------------- */

async function emitStateAfterChange(context: EventContext, version: number): Promise<void> {
  const { matchId, type } = context.socket.data
  const state = await readLiveState(matchId, type, version, context.database(), context.now())
  emitLiveStateByRole(context.nsp, state)
}

function emitTimerState(context: EventContext, timer: LiveTimer): void {
  const { matchId, type } = context.socket.data
  context.nsp.to(liveMatchRoom(matchId, type)).emit('timer:state', { ...timer, matchId })
}

function broadcastPresence(nsp: LiveNamespace, matchId: number, type: LiveMatchType): void {
  const room = liveMatchRoom(matchId, type)
  const sockets = [...nsp.sockets.values()].filter((socket) => socket.data.room === room)
  const presence = collectLivePresence(matchId, sockets as Iterable<PresenceSocket>)
  nsp.to(room).emit('presence', presence)
}

/* ------------------------------------------------------------------------- */
/* Mutation execution pipeline                                               */
/* ------------------------------------------------------------------------- */

async function executeMutation<P extends MutationPayload>(
  context: EventContext,
  event: MutationEvent,
  schema: z.ZodType<P>,
  run: (data: P, context: EventContext) => Promise<LiveAck> | LiveAck,
  payload: unknown,
  reply: (ack: LiveAck) => void,
): Promise<void> {
  const { role, judgeNo, matchId, type } = context.socket.data
  try {
    // 1. The role rule is enforced from the signed token, never the payload.
    if (!LIVE_ROLE_RIGHTS[role].includes(event)) {
      reply(ackError('FORBIDDEN', `role "${role}" may not emit "${event}"`))
      return
    }
    // 2. Scoring needs the token's judge number (the payload has no nomorJuri).
    if (LIVE_JUDGE_EVENTS.has(event) && judgeNo === null) {
      reply(ackError('FORBIDDEN', `"${event}" requires a juri token bound to a judge number`))
      return
    }
    // 3. Per-socket token bucket (validated before parsing on purpose).
    if (!context.bucket.take()) {
      reply(ackError('RATE_LIMITED', 'too many mutations, slow down'))
      return
    }
    // 4. Shape validation against the shared contract.
    const parsed = schema.safeParse(payload)
    if (!parsed.success) {
      reply(ackError('INVALID_PAYLOAD', describeIssues(parsed.error)))
      return
    }
    const data = parsed.data
    // 5. The token binds the match; a payload for another match is refused.
    if (data.matchId !== matchId) {
      reply(
        ackError(
          'FORBIDDEN',
          `token is bound to match ${matchId}, payload targets ${data.matchId}`,
        ),
      )
      return
    }
    // 6. Exactly-once idempotency. The reservation is inserted **synchronously,
    //    before any await**: two identical packets delivered in one Engine.IO
    //    polling payload (same event-loop turn) would both miss a cache that is
    //    only populated after the mutation's first await and double-apply.
    //    - existing pending  -> await the placeholder, then replay its ack;
    //    - existing done     -> replay the stored ack;
    //    - otherwise         -> reserve, run once, resolve for all waiters.
    const key = liveDedupeKey({ matchId, type, role, judgeNo, eventId: data.eventId })
    const existing = context.dedupe.get(key)
    if (existing !== null) {
      const prior = existing.state === 'pending' ? await existing.promise : existing.ack
      reply(asReplay(prior))
      return
    }

    const reservation = context.dedupe.reserve(key)
    let ack: LiveAck
    try {
      ack = await run(data, context)
    } catch (error) {
      // The placeholder must always settle: an unresolved promise would hang
      // every duplicate waiting on it.
      if (error instanceof DomainRejection) {
        ack = ackError(error.code, error.message, readMatchVersionSafe(context))
      } else {
        console.error(`[realtime:v2] "${event}" failed:`, error)
        ack = ackError('INTERNAL', 'Internal error')
      }
    }
    reservation.resolve(ack)
    reply(ack)
  } catch (error) {
    // Only pre-reservation failures reach here; no placeholder created.
    if (error instanceof DomainRejection) {
      reply(ackError(error.code, error.message, readMatchVersionSafe(context)))
      return
    }
    console.error(`[realtime:v2] "${event}" failed:`, error)
    reply(ackError('INTERNAL', 'Internal error'))
  }
}

/** Version read that must never mask the original failure. */
function readMatchVersionSafe(context: EventContext): number | undefined {
  try {
    const { matchId, type } = context.socket.data
    return readMatchVersion(matchId, type, context.database())
  } catch {
    return undefined
  }
}

function statusOrError(context: EventContext): 'BELUM_DIMULAI' | 'BERJALAN' | 'SELESAI' | null {
  const { matchId, type } = context.socket.data
  return readMatchStatus(matchId, type, context.database())
}

function unknownMatch(context: EventContext): LiveAckError {
  const { matchId, type } = context.socket.data
  return ackError('UNKNOWN_MATCH', `no ${type} match with id ${matchId}`)
}

/**
 * Tanding-only mutations on a seni match (or vice versa) are refused before any
 * domain call, so a token for one physical table can never write the other.
 */
function requireMatchKind(context: EventContext, kind: 'tanding' | 'seni'): LiveAckError | null {
  const { type } = context.socket.data
  const actual = type === 'tanding' ? 'tanding' : 'seni'
  if (actual === kind) return null
  return ackError('FORBIDDEN', `event not available for ${type} match (requires ${kind})`)
}

/* ------------------------------------------------------------------------- */
/* Tanding handlers                                                          */
/* ------------------------------------------------------------------------- */

async function scoreAdd(data: LiveScoreAddPayload, context: EventContext): Promise<LiveAck> {
  const kindError = requireMatchKind(context, 'tanding')
  if (kindError !== null) return kindError
  const status = statusOrError(context)
  if (status === null) return unknownMatch(context)
  const { matchId, type, judgeNo } = context.socket.data
  if (!canScore(status)) {
    return ackError(
      'INVALID_TRANSITION',
      `cannot score a match in status ${status}`,
      readMatchVersion(matchId, type, context.database()),
    )
  }

  const version = context.database().transaction((tx) => {
    const fresh = inputSkor(
      matchId,
      judgeNo as number,
      {
        sudut: data.side,
        ronde: data.round,
        indikator: data.indicator,
        nilai: data.points,
        // Legacy `nilaiString`: a plain number for points, a string for combos.
        nilaiString: data.label ?? data.points,
      },
      tx,
    )
    if (fresh === null) throw new DomainRejection('score entry rejected by the domain service')
    return bumpVersion(context, tx)
  })

  await emitStateAfterChange(context, version)
  return { ok: true, version }
}

async function scoreRemove(data: LiveScoreRemovePayload, context: EventContext): Promise<LiveAck> {
  const kindError = requireMatchKind(context, 'tanding')
  if (kindError !== null) return kindError
  const status = statusOrError(context)
  if (status === null) return unknownMatch(context)
  const { matchId, type, judgeNo } = context.socket.data
  if (!canScore(status)) {
    return ackError(
      'INVALID_TRANSITION',
      `cannot score a match in status ${status}`,
      readMatchVersion(matchId, type, context.database()),
    )
  }

  // `hapusSkor` returns null when no entry matched (legacy guard); that is an
  // idempotent no-op, not an error, so the ack stays `ok` without a version bump.
  const version = context.database().transaction((tx) => {
    const fresh = hapusSkor(matchId, judgeNo as number, data.round, data.side, tx)
    if (fresh === null) return null
    return bumpVersion(context, tx)
  })

  if (version === null) {
    return { ok: true, version: readMatchVersion(matchId, type, context.database()) }
  }
  await emitStateAfterChange(context, version)
  return { ok: true, version }
}

async function roundSet(data: LiveRoundSetPayload, context: EventContext): Promise<LiveAck> {
  const kindError = requireMatchKind(context, 'tanding')
  if (kindError !== null) return kindError
  const status = statusOrError(context)
  if (status === null) return unknownMatch(context)
  const { matchId, type } = context.socket.data
  if (!canScore(status)) {
    return ackError(
      'INVALID_TRANSITION',
      `cannot change the round of a match in status ${status}`,
      readMatchVersion(matchId, type, context.database()),
    )
  }

  const version = context.database().transaction((tx) => {
    // Domain clamps to 1..3 (legacy `kontrolRonde`) and persists `skor_ronde`.
    kontrolRonde(matchId, data.round, tx)
    return bumpVersion(context, tx)
  })

  await emitStateAfterChange(context, version)
  return { ok: true, version }
}

/** A peer match the legacy venue reset moved `BERJALAN -> BELUM_DIMULAI`. */
interface ResetMatch {
  matchId: number
  version: number
}

/**
 * Tanding `match:start` — runs the **legacy reset branch** of
 * `mulaiPertandingan(id, nomorGelanggang, null, db)`: every other `BERJALAN`
 * match in the same `nomor_gelanggang` is put back to `BELUM_DIMULAI` before the
 * target becomes `BERJALAN` (audit 03 §4.2). Otherwise two matches could be
 * running in one venue and the gelanggang/halaman resolvers would pick one
 * arbitrarily.
 *
 * Each peer that actually changed gets its own version bump, so the caller can
 * broadcast a fresh `state` frame to that match's room and any open screen
 * re-renders instead of silently keeping a stale `BERJALAN` state.
 *
 * `mulaiPertandingan` resets across **all** tournaments for the venue (the
 * legacy query had no tournament filter), so the peer scan does the same: one
 * `listPertandingan` per tournament. Read-only repository calls only — the
 * router never writes SQL itself.
 */
function startTandingWithVenueReset(
  context: EventContext,
  database: Db,
): { version: number; reset: ResetMatch[] } {
  const { matchId } = context.socket.data
  const target = findPertandingan(matchId, database)
  if (target === undefined) {
    throw new DomainRejection(`no tanding match with id ${matchId}`, 'UNKNOWN_MATCH')
  }

  const venue = target.nomor_gelanggang
  const peers =
    venue === null
      ? []
      : listPertandingan({ tournamentId: target.tournament_id, nomorGelanggang: venue }, database)
          .filter((row) => row.id !== matchId && row.status === 'BERJALAN')

  // `requestedStatus = null` is the legacy "Mulai" branch (venue reset).
  const result = mulaiPertandingan(matchId, null, null, database)
  if (result === null) {
    throw new DomainRejection(`no tanding match with id ${matchId}`, 'UNKNOWN_MATCH')
  }

  const version = bumpVersion(context, database)
  const reset = peers.map((peer) => ({
    matchId: peer.id,
    version: bumpMatchVersion(peer.id, 'tanding', database),
  }))
  return { version, reset }
}

async function matchStart(_data: LiveMatchStartPayload, context: EventContext): Promise<LiveAck> {
  const status = statusOrError(context)
  if (status === null) return unknownMatch(context)
  const { matchId, type } = context.socket.data
  const transition = transitionMatch(status, 'start')
  if (!transition.ok) {
    return ackError(
      'INVALID_TRANSITION',
      transition.message,
      readMatchVersion(matchId, type, context.database()),
    )
  }

  let version: number
  let resetMatches: ResetMatch[] = []
  if (type === 'tanding') {
    const applied = context.database().transaction((tx) => startTandingWithVenueReset(context, tx))
    version = applied.version
    resetMatches = applied.reset
  } else {
    // Same initialisation the v1 "Mulai Pertandingan" route runs, then status.
    initialiseSeniMatch(matchId, context.database())
    version = context.database().transaction((tx) => {
      setMatchStatus(matchId, type, 'BERJALAN', tx)
      return bumpVersion(context, tx)
    })
  }

  // Peers reset by the venue rule: bump + broadcast their own state frame.
  for (const reset of resetMatches) {
    const resetState = await readLiveState(
      reset.matchId,
      'tanding',
      reset.version,
      context.database(),
      context.now(),
    )
    emitLiveStateByRole(context.nsp, resetState)
  }

  await emitStateAfterChange(context, version)
  return { ok: true, version }
}

async function matchFinish(data: LiveMatchFinishPayload, context: EventContext): Promise<LiveAck> {
  const status = statusOrError(context)
  if (status === null) return unknownMatch(context)
  const { matchId, type } = context.socket.data
  const transition = transitionMatch(status, 'finish')
  if (!transition.ok) {
    return ackError(
      'INVALID_TRANSITION',
      transition.message,
      readMatchVersion(matchId, type, context.database()),
    )
  }

  const version = context.database().transaction((tx) => {
    if (type === 'tanding') {
      // Reuses the v1 announcement writer (winner side + canonical reason +
      // legacy skor_* split). Deviation V4 is deliberately preserved here:
      // the match stays `BERJALAN`, because the gelanggang/halaman loaders
      // resolve only the running match and setting `SELESAI` would 404 the
      // operator page right after submitting the announcement. (Seni publish
      // still sets `SELESAI` — deviation V1.)
      const announcement = pengumumanPemenangBaru(
        {
          pertandingan_id: matchId,
          sudut: data.winner,
          alasan_kemenangan: data.reason,
          url: '/',
        },
        tx,
      )
      if (!announcement.ok) throw new DomainRejection(announcement.error)
    } else {
      // Seni performances use publish for the official result; `match:finish`
      // mirrors the v1 seni lifecycle by marking the performance finished.
      setMatchStatus(matchId, type, 'SELESAI', tx)
    }
    return bumpVersion(context, tx)
  })

  await emitStateAfterChange(context, version)
  return { ok: true, version }
}

/* ------------------------------------------------------------------------- */
/* Timer handlers (persisted; no version bump, `timer:state` broadcast)      */
/* ------------------------------------------------------------------------- */

type TimerCommand = 'set' | 'start' | 'stop' | 'reset'

function applyTimerCommand(
  context: EventContext,
  command: TimerCommand,
  seconds?: number,
): LiveAck {
  const status = statusOrError(context)
  if (status === null) return unknownMatch(context)
  const { matchId, type } = context.socket.data
  const database = context.database()

  if (!canRunTimer(status)) {
    return ackError(
      'INVALID_TRANSITION',
      `cannot operate the timer of a match in status ${status}`,
      readMatchVersion(matchId, type, database),
    )
  }

  const now = context.now()
  const current = readMatchTimer(matchId, type, database) ?? emptyLiveTimer(type, now)
  const mode = liveTimerMode(type)
  const stamp = timerStamp(now)

  let timer: LiveTimer | null = null
  switch (command) {
    case 'set':
      timer = {
        mode,
        running: false,
        startedAt: 0,
        durationSeconds: Math.max(0, Math.trunc(seconds ?? 0)),
        updatedAt: stamp,
      }
      break
    case 'start':
      if (current.running) {
        // Idempotent: keep the authoritative clock untouched.
        return { ok: true, version: readMatchVersion(matchId, type, database) }
      }
      timer = {
        mode,
        running: true,
        // Epoch ms anchor; clients derive the display with `timerSeconds()`.
        startedAt: now,
        durationSeconds: current.durationSeconds,
        updatedAt: stamp,
      }
      break
    case 'stop': {
      if (!current.running) {
        return { ok: true, version: readMatchVersion(matchId, type, database) }
      }
      // Freeze the displayed value: remaining seconds (countdown) or elapsed
      // seconds so far (countup), matching `timerSeconds()`'s derivation.
      timer = {
        mode,
        running: false,
        startedAt: 0,
        durationSeconds: timerSeconds({ ...current, mode }, now),
        updatedAt: stamp,
      }
      break
    }
    case 'reset':
      timer = { mode, running: false, startedAt: 0, durationSeconds: 0, updatedAt: stamp }
      break
  }

  writeMatchTimer(matchId, type, timer, database)
  emitTimerState(context, timer)
  return { ok: true, version: readMatchVersion(matchId, type, database) }
}

function timerSet(data: LiveTimerSetPayload, context: EventContext): LiveAck {
  return applyTimerCommand(context, 'set', data.seconds)
}

function timerStart(_data: LiveTimerCommandPayload, context: EventContext): LiveAck {
  return applyTimerCommand(context, 'start')
}

function timerStop(_data: LiveTimerCommandPayload, context: EventContext): LiveAck {
  return applyTimerCommand(context, 'stop')
}

function timerReset(_data: LiveTimerCommandPayload, context: EventContext): LiveAck {
  return applyTimerCommand(context, 'reset')
}

/* ------------------------------------------------------------------------- */
/* Seni handler                                                              */
/* ------------------------------------------------------------------------- */

/** Domain service result: the fresh payload, or `null` when it rejected. */
type SeniScoringResult = unknown | null

async function seniScoring(
  kind: Exclude<LiveSeniCommandPayload['kind'], 'start' | 'publish'>,
  matchId: number,
  judgeNo: number,
  data: Record<string, unknown>,
  database: Db,
): Promise<SeniScoringResult> {
  switch (kind) {
    case 'pengurangan': {
      if (data.nomorJurus === undefined) return null
      return inputSkorPengurangan(
        matchId,
        judgeNo,
        { nomorJurus: data.nomorJurus, nilai: toInteger(data.nilai) ?? -1 },
        database,
      )
    }
    case 'kemantapan': {
      const nilai = toInteger(data.nilai)
      if (nilai === null) return null
      return inputSkorKemantapan(matchId, judgeNo, nilai, database)
    }
    case 'hukuman': {
      if (typeof data.kategori !== 'string') return null
      return inputSkorHukuman(
        matchId,
        judgeNo,
        { kategori: data.kategori, nilai: toInteger(data.nilai) ?? -5 },
        database,
      )
    }
    case 'hukuman-ganda': {
      if (typeof data.kategori !== 'string') return null
      return inputSkorHukumanGanda(matchId, judgeNo, data.kategori, database)
    }
    case 'remove-hukuman':
      return hapusSkorHukuman(matchId, judgeNo, database)
    case 'ganda': {
      const nilai = toInteger(data.nilai)
      if (nilai === null || typeof data.kategoriNilai !== 'string') return null
      return inputSkorGanda(matchId, judgeNo, nilai, data.kategoriNilai, database)
    }
    case 'remove-ganda':
      return hapusSkorHukumanGanda(matchId, judgeNo, database)
    case 'disqualify':
      return setDiskualifikasi(matchId, judgeNo, database)
  }
}

async function seniCommand(data: LiveSeniCommandPayload, context: EventContext): Promise<LiveAck> {
  const kindError = requireMatchKind(context, 'seni')
  if (kindError !== null) return kindError
  const status = statusOrError(context)
  if (status === null) return unknownMatch(context)
  const { matchId, type, judgeNo } = context.socket.data
  const database = context.database()

  if (data.kind === 'start') {
    const transition = transitionMatch(status, 'start')
    if (!transition.ok) {
      return ackError(
        'INVALID_TRANSITION',
        transition.message,
        readMatchVersion(matchId, type, database),
      )
    }
    initialiseSeniMatch(matchId, database)
    const version = database.transaction((tx) => {
      setMatchStatus(matchId, type, 'BERJALAN', tx)
      return bumpVersion(context, tx)
    })
    await emitStateAfterChange(context, version)
    return { ok: true, version }
  }

  if (data.kind === 'publish') {
    if (status !== 'BERJALAN') {
      return ackError(
        'INVALID_TRANSITION',
        `cannot publish a match in status ${status}`,
        readMatchVersion(matchId, type, database),
      )
    }
    // Computes + stores the official result and marks the match SELESAI (v2's
    // deliberate deviation from the legacy publish status, shared/match-state).
    const fresh = await seniPengumumanSkor(matchId, type, database)
    if (fresh === null) {
      throw new DomainRejection('publish rejected: match is not initialised')
    }
    const version = bumpVersion(context, database)
    await emitStateAfterChange(context, version)
    return { ok: true, version }
  }

  if (!canScore(status)) {
    return ackError(
      'INVALID_TRANSITION',
      `cannot score a match in status ${status}`,
      readMatchVersion(matchId, type, database),
    )
  }

  const dataRecord = asRecord(data.data)
  const judge = judgeNo ?? toInteger(dataRecord.nomorJuri)
  if (judge === null) {
    return ackError('INVALID_PAYLOAD', `"${data.kind}" requires a judge number (juri token or data.nomorJuri)`)
  }

  const fresh = await seniScoring(data.kind, matchId, judge, dataRecord, database)
  if (fresh === null) {
    return ackError(
      'INVALID_PAYLOAD',
      `"${data.kind}" rejected by the domain service (match not initialised or invalid data)`,
    )
  }

  const version = bumpVersion(context, database)
  await emitStateAfterChange(context, version)
  return { ok: true, version }
}

/* ------------------------------------------------------------------------- */
/* Version bump helper                                                       */
/* ------------------------------------------------------------------------- */

/** Single version writer: `live-repos.bumpMatchVersion` on the injected DB. */
function bumpVersion(context: EventContext, database: Db): number {
  const { matchId, type } = context.socket.data
  return bumpMatchVersion(matchId, type, database)
}

/* ------------------------------------------------------------------------- */
/* Handler registration                                                      */
/* ------------------------------------------------------------------------- */

function registerSyncHandler(context: EventContext): void {
  const { socket } = context
  socket.on('sync', (payload: LiveSyncPayload, ackFn: unknown) => {
    const reply = ackOf(ackFn)
    void (async () => {
      try {
        const parsed = liveSyncPayloadSchema.safeParse(payload)
        if (!parsed.success) {
          reply(ackError('INVALID_PAYLOAD', describeIssues(parsed.error)))
          return
        }
        const { matchId, type } = socket.data
        if (parsed.data.matchId !== matchId) {
          reply(
            ackError(
              'FORBIDDEN',
              `token is bound to match ${matchId}, sync targets ${parsed.data.matchId}`,
            ),
          )
          return
        }
        const database = context.database()
        if (readMatchStatus(matchId, type, database) === null) {
          reply(unknownMatch(context))
          return
        }
        const version = readMatchVersion(matchId, type, database)
        const state = await readLiveState(matchId, type, version, database, context.now())
        reply({ ok: true, version, state: liveStateForRole(state, socket.data.role) })
      } catch (error) {
        console.error('[realtime:v2] "sync" failed:', error)
        reply(ackError('INTERNAL', 'Internal error'))
      }
    })()
  })
}

function registerMutationHandler<P extends MutationPayload>(
  context: EventContext,
  event: MutationEvent,
  schema: z.ZodType<P>,
  run: (data: P, context: EventContext) => Promise<LiveAck> | LiveAck,
): void {
  // The shared event map types `socket.on` per event; the generic wrapper needs
  // one loose listener shape, so the cast is local to registration only.
  const listen = context.socket as unknown as {
    on(event: string, listener: (payload: unknown, ack?: unknown) => void): void
  }
  listen.on(event, (payload, ackFn) => {
    const reply = ackOf(ackFn)
    void executeMutation(context, event, schema, run, payload, reply)
  })
}

function registerHandlers(context: EventContext): void {
  registerSyncHandler(context)

  registerMutationHandler(context, 'score:add', liveScoreAddPayloadSchema, scoreAdd)
  registerMutationHandler(context, 'score:remove', liveScoreRemovePayloadSchema, scoreRemove)
  registerMutationHandler(context, 'round:set', liveRoundSetPayloadSchema, roundSet)
  registerMutationHandler(context, 'match:start', liveMatchStartPayloadSchema, matchStart)
  registerMutationHandler(context, 'match:finish', liveMatchFinishPayloadSchema, matchFinish)
  registerMutationHandler(context, 'timer:set', liveTimerSetPayloadSchema, timerSet)
  registerMutationHandler(context, 'timer:start', liveTimerCommandPayloadSchema, timerStart)
  registerMutationHandler(context, 'timer:stop', liveTimerCommandPayloadSchema, timerStop)
  registerMutationHandler(context, 'timer:reset', liveTimerCommandPayloadSchema, timerReset)
  registerMutationHandler(context, 'seni:command', liveSeniCommandPayloadSchema, seniCommand)
}

/* ------------------------------------------------------------------------- */
/* Namespace registration                                                    */
/* ------------------------------------------------------------------------- */

/**
 * Create (or get) the `/live` namespace on an already-bound Socket.IO server.
 *
 * `io.of('/live')` works with `@socket.io/bun-engine` because the engine only
 * feeds transport connections into `io`'s client; namespace CONNECT packets are
 * dispatched by socket.io itself (verified by `tests/realtime/v2-server`).
 */
export function registerLiveNamespace(io: Server, options: LiveV2Options = {}): LiveNamespaceHandle {
  const nsp = io.of(LIVE_NAMESPACE) as unknown as LiveNamespace
  const database = options.database
  const now = options.now ?? (() => Date.now())
  const dedupe = createLiveDedupe({ ttlMs: options.dedupeTtlMs ?? LIVE_DEDUPE_TTL_MS, now })

  const dbFor = (): Db => database ?? appDb()

  nsp.use((socket, next) => {
    const auth = socket.handshake.auth as { token?: unknown } | undefined
    const token = auth !== undefined && auth !== null ? auth.token : undefined
    const claims = typeof token === 'string' ? verifyLiveToken(token) : null
    if (claims === null) {
      next(new Error('UNAUTHORIZED: invalid or expired live token'))
      return
    }
    socket.data = {
      matchId: claims.matchId,
      type: claims.type,
      role: claims.role,
      judgeNo: claims.judgeNo ?? null,
      room: liveMatchRoom(claims.matchId, claims.type),
    }
    next()
  })

  nsp.on('connection', (socket: LiveSocket) => {
    const { matchId, role, type } = socket.data
    socket.join(liveMatchRoom(matchId, type))
    socket.join(liveRoleRoom(matchId, role, type))

    const context: EventContext = {
      nsp,
      socket,
      database: dbFor,
      now,
      dedupe,
      bucket: createLiveTokenBucket({
        perSecond: options.rateLimitPerSecond ?? LIVE_RATE_PER_SECOND,
        burst: options.rateLimitBurst ?? LIVE_RATE_BURST,
        now,
      }),
    }

    registerHandlers(context)
    broadcastPresence(nsp, matchId, type)
    socket.on('disconnect', () => {
      broadcastPresence(nsp, matchId, type)
    })
  })

  // Out-of-band HTTP mutations (seni/tanding mulai-pertandingan, winner
  // announcement) reach this namespace through `broadcastMatchState()`.
  bindLiveNamespace({ nsp, database, now })

  return {
    shutdown() {
      nsp.emit('server:shutdown')
    },
  }
}
