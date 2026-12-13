import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { config } from '../config'
import {
  LIVE_TOKEN_TTL_SECONDS,
  liveMatchTypeSchema,
  liveRoleSchema,
  type LiveMatchType,
  type LiveRole,
  type LiveTokenClaims,
} from '../../shared/realtime'

const liveTokenClaimsSchema = z.strictObject({
  matchId: z.number().int().positive(),
  type: liveMatchTypeSchema,
  role: liveRoleSchema,
  judgeNo: z.number().int().min(1).max(5).optional(),
  exp: z.number().int().positive(),
})

interface MintLiveTokenInput {
  matchId: number
  type: LiveMatchType
  role: LiveRole
  judgeNo?: number
}

interface MintLiveTokenOptions {
  now?: number
  ttlSeconds?: number
}

interface MintedLiveToken {
  token: string
  claims: LiveTokenClaims
  expiresAt: number
}

function encodeSegment(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url')
}

function decodeSegment(segment: string): string | null {
  if (segment === '' || !/^[A-Za-z0-9_-]+$/.test(segment)) return null
  try {
    const text = Buffer.from(segment, 'base64url').toString('utf8')
    return text === '' ? null : text
  } catch {
    return null
  }
}

function signLiveTokenPayload(payloadSegment: string, secret: string = config.appKey): string {
  return createHmac('sha256', secret).update(payloadSegment, 'utf8').digest('base64url')
}

export function mintLiveToken(
  input: MintLiveTokenInput,
  options: MintLiveTokenOptions = {},
): MintedLiveToken {
  const now = options.now ?? Date.now()
  const ttlSeconds = options.ttlSeconds ?? LIVE_TOKEN_TTL_SECONDS
  const exp = Math.floor(now / 1000) + Math.max(0, Math.trunc(ttlSeconds))

  const claims: LiveTokenClaims = {
    matchId: input.matchId,
    type: input.type,
    role: input.role,
    ...(input.judgeNo === undefined ? {} : { judgeNo: input.judgeNo }),
    exp,
  }
  // Round-trip through the runtime guard so minting can never emit a token that
  // verify() would reject for a reason other than time.
  const parsed = liveTokenClaimsSchema.parse(claims)
  const payloadSegment = encodeSegment(JSON.stringify(parsed))
  const token = `${payloadSegment}.${signLiveTokenPayload(payloadSegment)}`
  return { token, claims: parsed, expiresAt: exp }
}

export function verifyLiveToken(token: string, options: { now?: number } = {}): LiveTokenClaims | null {
  if (typeof token !== 'string') return null
  const dot = token.indexOf('.')
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return null

  const payloadSegment = token.slice(0, dot)
  const signatureSegment = token.slice(dot + 1)

  const expected = new Uint8Array(Buffer.from(signLiveTokenPayload(payloadSegment), 'base64url'))
  const given = new Uint8Array(Buffer.from(signatureSegment, 'base64url'))
  if (expected.length === 0 || given.length !== expected.length) return null
  if (!timingSafeEqual(expected, given)) return null

  const payload = decodeSegment(payloadSegment)
  if (payload === null) return null

  let raw: unknown
  try {
    raw = JSON.parse(payload)
  } catch {
    return null
  }

  const parsed = liveTokenClaimsSchema.safeParse(raw)
  if (!parsed.success) return null
  if (parsed.data.exp <= Math.floor((options.now ?? Date.now()) / 1000)) return null
  return parsed.data
}
