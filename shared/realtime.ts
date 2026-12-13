import { z } from 'zod'

export const LIVE_NAMESPACE = '/live'

export function liveTokenPath(tournamentId: number | string): string {
  return `/api/turnamen/${tournamentId}/live/token`
}

export const LIVE_TOKEN_TTL_SECONDS = 8 * 60 * 60

export const LIVE_DEDUPE_TTL_MS = 10 * 60 * 1000

export const LIVE_RATE_PER_SECOND = 20
export const LIVE_RATE_BURST = 40

export const liveRoleSchema = z.enum(['admin', 'dewan', 'juri', 'timer', 'display'])
export type LiveRole = z.infer<typeof liveRoleSchema>

export const liveMatchTypeSchema = z.enum(['tanding', 'tunggal', 'ganda', 'regu', 'seni'])
export type LiveMatchType = z.infer<typeof liveMatchTypeSchema>

export interface LiveTokenClaims {
  matchId: number
  type: LiveMatchType
  role: LiveRole
  judgeNo?: number
  exp: number
}

const liveTokenResponseSchema = z.strictObject({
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

const liveTimerSchema = z.strictObject({
  mode: z.enum(['countdown', 'countup']),
  running: z.boolean(),
  startedAt: z.number().int(),
  durationSeconds: z.number().int().min(0),
  updatedAt: z.string(),
})
export type LiveTimer = z.infer<typeof liveTimerSchema>

export function formatLiveClock(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0
  const withinHour = safe % 3600
  const minutes = Math.floor(withinHour / 60)
  const seconds = withinHour % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function timerSeconds(timer: LiveTimer, now: number = Date.now()): number {
  if (!timer.running) return Math.max(0, timer.durationSeconds)
  const elapsed = Math.max(0, Math.floor((now - timer.startedAt) / 1000))
  if (timer.mode === 'countdown') {
    return Math.max(0, timer.durationSeconds - elapsed)
  }
  return Math.max(0, timer.durationSeconds + elapsed)
}

export interface LiveState<TType extends LiveMatchType = LiveMatchType, TPayload = unknown> {
  matchId: number
  type: TType
  version: number
  payload: TPayload
  timer: LiveTimer
}

const liveErrorCodeSchema = z.enum([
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
  state?: LiveState<LiveMatchType, TState>
  replayed?: boolean
}

export interface LiveAckError {
  ok: false
  code: LiveErrorCode
  message: string
  version?: number
}

export type LiveAck<TState = unknown> = LiveAckOk<TState> | LiveAckError

const matchIdSchema = z.number().int().positive()
const eventIdSchema = z.string().min(1).max(120)
const roundSchema = z.number().int().min(1).max(3)
const sideSchema = z.enum(['merah', 'biru'])

export const liveSyncPayloadSchema = z.strictObject({
  matchId: matchIdSchema,
  sinceVersion: z.number().int().min(0).optional(),
})
export type LiveSyncPayload = z.infer<typeof liveSyncPayloadSchema>

export const liveScoreAddPayloadSchema = z.strictObject({
  matchId: matchIdSchema,
  eventId: eventIdSchema,
  round: roundSchema,
  side: sideSchema,
  indicator: z.enum(['+', '-']).optional(),
  points: z.number().int().min(-100).max(100),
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

const seniCommandKindSchema = z.enum([
  'pengurangan',
  'kemantapan',
  'hukuman',
  'hukuman-ganda',
  'remove-hukuman',
  'ganda',
  'remove-ganda',
  'disqualify',
  'publish',
  'start',
])

export const liveSeniCommandPayloadSchema = z.strictObject({
  matchId: matchIdSchema,
  eventId: eventIdSchema,
  kind: seniCommandKindSchema,
  data: z.record(z.string(), z.unknown()).optional(),
})
export type LiveSeniCommandPayload = z.infer<typeof liveSeniCommandPayloadSchema>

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
  state: (state: LiveState) => void
  'timer:state': (timer: LiveTimer & { matchId: number }) => void
  presence: (presence: LivePresence) => void
  error: (error: { code: LiveErrorCode; message: string; eventId?: string }) => void
  'server:shutdown': () => void
}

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
  timer: ['sync', 'round:set', 'timer:set', 'timer:start', 'timer:stop', 'timer:reset'],
  display: ['sync'],
}

export const LIVE_JUDGE_EVENTS: ReadonlySet<keyof LiveClientToServerEvents> = new Set([
  'score:add',
  'score:remove',
])
