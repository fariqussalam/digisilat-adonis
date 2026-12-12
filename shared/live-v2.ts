/**
 * Realtime v2 wire contract — one file imported by the Bun server (`/live`
 * namespace) and the React live screens.
 *
 * Design rules (docs/REALTIME_V2.md):
 * - Every mutation carries a client-generated `eventId`; the server dedupes it
 *   for 10 minutes and replays the original ack, so an outbox retry after a
 *   socket reconnect can never double-score.
 * - Every match has a monotonically increasing `version`; clients drop state
 *   with an older version and `sync` when they detect a gap.
 * - Acks are the only success signal. `{ ok: false }` is a protocol error the
 *   client must not retry blindly.
 * - Timer state is server-authoritative (persisted in `match_timer`); clients
 *   derive the display locally and correct it on every `timer:state`/`sync`.
 *
 * The legacy v1 contract (`src/realtime/contract.ts`, `shared/live.ts`) is
 * untouched and keeps running beside v2 until every live screen is migrated.
 */
import { z } from 'zod'

/* ------------------------------------------------------------------------- */
/* Namespace, endpoint, limits                                                */
/* ------------------------------------------------------------------------- */

/** Socket.IO namespace for React live screens (v2). */
export const LIVE_NAMESPACE = '/live'

/** Token endpoint for the `/live` handshake, scoped to one tournament. */
export function liveTokenPath(tournamentId: number | string): string {
  return `/api/turnamen/${tournamentId}/live/token`
}

/** Signed room-token lifetime (8 h — a tournament day with margin). */
export const LIVE_TOKEN_TTL_SECONDS = 8 * 60 * 60

/** Idempotency window for `(matchId, role, judgeNo, eventId)` replays. */
export const LIVE_DEDUPE_TTL_MS = 10 * 60 * 1000

/** Per-socket mutation token bucket: sustained rate and burst capacity. */
export const LIVE_RATE_PER_SECOND = 20
export const LIVE_RATE_BURST = 40

/* ------------------------------------------------------------------------- */
/* Identity                                                                  */
/* ------------------------------------------------------------------------- */

export const liveRoleSchema = z.enum(['admin', 'dewan', 'juri', 'timer', 'display'])
export type LiveRole = z.infer<typeof liveRoleSchema>

/** Match type: tanding, the three seni disciplines, or the seni operator page. */
export const liveMatchTypeSchema = z.enum(['tanding', 'tunggal', 'ganda', 'regu', 'seni'])
export type LiveMatchType = z.infer<typeof liveMatchTypeSchema>

/**
 * What a `/live` connection is allowed to do. Enforced server-side from the
 * signed token, never from client-supplied event data.
 */
export interface LiveTokenClaims {
  v: 2
  matchId: number
  type: LiveMatchType
  role: LiveRole
  /** 1..5 for `juri`, omitted for the other roles. */
  judgeNo?: number
  /** Unix epoch seconds. */
  exp: number
}

/** `GET /api/turnamen/:tid/live/token` response. */
export const liveTokenResponseSchema = z.strictObject({
  token: z.string().min(1),
  expiresAt: z.number().int(),
  claims: z.strictObject({
    matchId: z.number().int(),
    type: liveMatchTypeSchema,
    role: liveRoleSchema,
    judgeNo: z.number().int().optional(),
  }),
})
export type LiveTokenResponse = z.infer<typeof liveTokenResponseSchema>

/* ------------------------------------------------------------------------- */
/* Timer                                                                     */
/* ------------------------------------------------------------------------- */

/**
 * Server-authoritative timer. `startedAt` is the epoch ms at which the current
 * run began (`0` when stopped); `durationSeconds` is the countdown length
 * (tanding) or the accumulated elapsed time (seni, `mode: 'countup'`).
 */
export const liveTimerSchema = z.strictObject({
  mode: z.enum(['countdown', 'countup']),
  running: z.boolean(),
  startedAt: z.number().int(),
  durationSeconds: z.number().int().min(0),
  updatedAt: z.string(),
})
export type LiveTimer = z.infer<typeof liveTimerSchema>

/** `mm:ss` — the live screens' display format (legacy `substring(3)` shape). */
export function formatLiveClock(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0
  const withinHour = safe % 3600
  const minutes = Math.floor(withinHour / 60)
  const seconds = withinHour % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

/**
 * Derive the displayed seconds from a server timer at wall-clock `now`.
 * Countdown clamps at 0; countup keeps growing.
 */
export function timerSeconds(timer: LiveTimer, now: number = Date.now()): number {
  if (!timer.running) return Math.max(0, timer.durationSeconds)
  const elapsed = Math.max(0, Math.floor((now - timer.startedAt) / 1000))
  if (timer.mode === 'countdown') {
    return Math.max(0, timer.durationSeconds - elapsed)
  }
  return Math.max(0, timer.durationSeconds + elapsed)
}

/* ------------------------------------------------------------------------- */
/* State envelope                                                             */
/* ------------------------------------------------------------------------- */

/**
 * Full match state. `payload` is the existing v1 broadcast payload
 * (`TandingPayloadWire` / the seni payload) — the server does not invent a new
 * scoring projection, so every legacy quirk the screens were built against is
 * preserved byte-for-byte.
 */
export interface LiveState<TType extends LiveMatchType = LiveMatchType, TPayload = unknown> {
  matchId: number
  type: TType
  version: number
  payload: TPayload
  timer: LiveTimer
}

/** Loose runtime guard the client uses before applying a frame. */
export const liveStateSchema = z.strictObject({
  matchId: z.number().int(),
  type: liveMatchTypeSchema,
  version: z.number().int().min(0),
  payload: z.unknown(),
  timer: liveTimerSchema,
})

/* ------------------------------------------------------------------------- */
/* Acks                                                                      */
/* ------------------------------------------------------------------------- */

export const liveErrorCodeSchema = z.enum([
  'INVALID_PAYLOAD',
  'FORBIDDEN',
  'INVALID_TRANSITION',
  'UNKNOWN_MATCH',
  'RATE_LIMITED',
  'STALE_VERSION',
  'INTERNAL',
])
export type LiveErrorCode = z.infer<typeof liveErrorCodeSchema>

export interface LiveAckOk<TState = unknown> {
  ok: true
  version: number
  /** Present on `sync` and on replays; omitted on ordinary mutation acks. */
  state?: LiveState<LiveMatchType, TState>
  /** The ack is a replay of an earlier `eventId` (dedupe hit). */
  replayed?: boolean
}

export interface LiveAckError {
  ok: false
  code: LiveErrorCode
  message: string
  /** Last known version, when the server has one (INVALID_TRANSITION, …). */
  version?: number
}

export type LiveAck<TState = unknown> = LiveAckOk<TState> | LiveAckError

export const liveAckOkSchema = z.strictObject({
  ok: z.literal(true),
  version: z.number().int().min(0),
  state: liveStateSchema.optional(),
  replayed: z.boolean().optional(),
})

export const liveAckErrorSchema = z.strictObject({
  ok: z.literal(false),
  code: liveErrorCodeSchema,
  message: z.string(),
  version: z.number().int().min(0).optional(),
})

export const liveAckSchema = z.discriminatedUnion('ok', [liveAckOkSchema, liveAckErrorSchema])

/* ------------------------------------------------------------------------- */
/* Client → server payloads                                                  */
/* ------------------------------------------------------------------------- */

const matchIdSchema = z.number().int().positive()
const eventIdSchema = z.string().min(1).max(120)
const roundSchema = z.number().int().min(1).max(3)
const sideSchema = z.enum(['merah', 'biru'])

export const liveSyncPayloadSchema = z.strictObject({
  matchId: matchIdSchema,
  /** Optional: the client's last known version for a gap check. */
  sinceVersion: z.number().int().min(0).optional(),
})
export type LiveSyncPayload = z.infer<typeof liveSyncPayloadSchema>

/** Tanding score entry (`input-skor` equivalent). */
export const liveScoreAddPayloadSchema = z.strictObject({
  matchId: matchIdSchema,
  eventId: eventIdSchema,
  round: roundSchema,
  side: sideSchema,
  indicator: z.enum(['+', '-']).optional(),
  points: z.number().int().min(-100).max(100),
  /** Legacy `nilaiString`: `"3"`, `"1+3"`, `"1+1"`, … (defaults to points). */
  label: z.union([z.string().max(24), z.number()]).optional(),
})
export type LiveScoreAddPayload = z.infer<typeof liveScoreAddPayloadSchema>

export const liveScoreRemovePayloadSchema = z.strictObject({
  matchId: matchIdSchema,
  eventId: eventIdSchema,
  round: roundSchema,
  side: sideSchema,
})
export type LiveScoreRemovePayload = z.infer<typeof liveScoreRemovePayloadSchema>

export const liveRoundSetPayloadSchema = z.strictObject({
  matchId: matchIdSchema,
  eventId: eventIdSchema,
  round: roundSchema,
})
export type LiveRoundSetPayload = z.infer<typeof liveRoundSetPayloadSchema>

export const liveMatchStartPayloadSchema = z.strictObject({
  matchId: matchIdSchema,
  eventId: eventIdSchema,
})
export type LiveMatchStartPayload = z.infer<typeof liveMatchStartPayloadSchema>

export const liveMatchFinishPayloadSchema = z.strictObject({
  matchId: matchIdSchema,
  eventId: eventIdSchema,
  winner: sideSchema,
  /** Canonical reason enum (matches the DB column). */
  reason: z.enum([
    'MENANG_ANGKA',
    'MENANG_TEKNIK',
    'MENANG_MUTLAK',
    'MENANG_WMP',
    'MENANG_UNDUR_DIRI',
    'MENANG_DISKUALIFIKASI',
    'MENANG_BYE',
    'LAINNYA',
  ]),
})
export type LiveMatchFinishPayload = z.infer<typeof liveMatchFinishPayloadSchema>

export const liveTimerSetPayloadSchema = z.strictObject({
  matchId: matchIdSchema,
  eventId: eventIdSchema,
  seconds: z.number().int().min(0).max(24 * 60 * 60),
})
export type LiveTimerSetPayload = z.infer<typeof liveTimerSetPayloadSchema>

export const liveTimerCommandPayloadSchema = z.strictObject({
  matchId: matchIdSchema,
  eventId: eventIdSchema,
})
export type LiveTimerCommandPayload = z.infer<typeof liveTimerCommandPayloadSchema>

/**
 * Seni scoring commands. The payload stays loose on purpose: the server maps
 * each `kind` to the same domain normalisers the v1 handlers use
 * (`src/domain/seni-live.ts`), so validation lives in one place.
 */
export const seniCommandKindSchema = z.enum([
  'pengurangan',
  'kemantapan',
  'hukuman',
  /** Ganda-only penalty increment (`inputSkorHukumanGanda(kategori)`). */
  'hukuman-ganda',
  'remove-hukuman',
  'ganda',
  'remove-ganda',
  'disqualify',
  'publish',
  'start',
])
export type SeniCommandKind = z.infer<typeof seniCommandKindSchema>

export const liveSeniCommandPayloadSchema = z.strictObject({
  matchId: matchIdSchema,
  eventId: eventIdSchema,
  kind: seniCommandKindSchema,
  data: z.record(z.string(), z.unknown()).optional(),
})
export type LiveSeniCommandPayload = z.infer<typeof liveSeniCommandPayloadSchema>

/* ------------------------------------------------------------------------- */
/* Socket.IO event maps                                                      */
/* ------------------------------------------------------------------------- */

/** `socket.handshake.auth` for the `/live` namespace. */
export interface LiveHandshakeAuth {
  token: string
}

export interface LiveSocketData {
  matchId: number
  type: LiveMatchType
  role: LiveRole
  judgeNo: number | null
  room: string
}

export interface LiveClientToServerEvents {
  sync: (payload: LiveSyncPayload, ack: (result: LiveAck) => void) => void
  'score:add': (payload: LiveScoreAddPayload, ack: (result: LiveAck) => void) => void
  'score:remove': (payload: LiveScoreRemovePayload, ack: (result: LiveAck) => void) => void
  'round:set': (payload: LiveRoundSetPayload, ack: (result: LiveAck) => void) => void
  'match:start': (payload: LiveMatchStartPayload, ack: (result: LiveAck) => void) => void
  'match:finish': (payload: LiveMatchFinishPayload, ack: (result: LiveAck) => void) => void
  'timer:set': (payload: LiveTimerSetPayload, ack: (result: LiveAck) => void) => void
  'timer:start': (payload: LiveTimerCommandPayload, ack: (result: LiveAck) => void) => void
  'timer:stop': (payload: LiveTimerCommandPayload, ack: (result: LiveAck) => void) => void
  'timer:reset': (payload: LiveTimerCommandPayload, ack: (result: LiveAck) => void) => void
  'seni:command': (payload: LiveSeniCommandPayload, ack: (result: LiveAck) => void) => void
}

export interface LivePresenceEntry {
  role: LiveRole
  judgeNo?: number
}

export interface LivePresence {
  matchId: number
  connected: LivePresenceEntry[]
}

export interface LiveServerToClientEvents {
  /** Full state after a version change (broadcast + sync ack). */
  state: (state: LiveState) => void
  'timer:state': (timer: LiveTimer & { matchId: number }) => void
  presence: (presence: LivePresence) => void
  error: (error: { code: LiveErrorCode; message: string; eventId?: string }) => void
  /** Emitted once before a planned server shutdown. */
  'server:shutdown': () => void
}

/* ------------------------------------------------------------------------- */
/* Roles                                                                     */
/* ------------------------------------------------------------------------- */

/** Which mutation events a role may invoke (server-enforced). */
export const LIVE_ROLE_RIGHTS: Record<
  LiveRole,
  ReadonlyArray<keyof LiveClientToServerEvents>
> = {
  admin: [
    'sync',
    'match:start',
    'match:finish',
    'round:set',
    'timer:set',
    'timer:start',
    'timer:stop',
    'timer:reset',
    'seni:command',
  ],
  dewan: [
    'sync',
    'match:start',
    'match:finish',
    'round:set',
    'timer:set',
    'timer:start',
    'timer:stop',
    'timer:reset',
    'seni:command',
  ],
  juri: ['sync', 'score:add', 'score:remove', 'seni:command'],
  // The legacy timer page also owns the Kontrol Ronde buttons (audit 03 §4.2).
  timer: ['sync', 'round:set', 'timer:set', 'timer:start', 'timer:stop', 'timer:reset'],
  display: ['sync'],
}

/** `juri` events that also require a `judgeNo` on the token. */
export const LIVE_JUDGE_EVENTS: ReadonlySet<keyof LiveClientToServerEvents> = new Set([
  'score:add',
  'score:remove',
])
