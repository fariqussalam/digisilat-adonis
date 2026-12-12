/**
 * Realtime v2 capability tokens — `base64url(claims).hmacSha256(APP_KEY)`.
 *
 * The `/api/turnamen/:tid/live/token` route mints one per live screen; the `/live`
 * namespace handshake verifies it before the socket may join any room. The
 * claims bind `matchId` + `type` + `role` (+ `judgeNo` for `juri`) so a stale
 * tab or a copy-pasted URL cannot write to another match or role, and the
 * `judgeNo` a `juri` screen scores with comes from the token, never from the
 * event payload.
 *
 * This is a **capability**, not authentication: auth is deferred (decision
 * 2026-12-10, docs/REALTIME_V2.md §3), so anyone who can reach the token
 * endpoint can mint any role. It stops accidental cross-match/cross-role
 * writes and makes the role rule explicit; it is not an identity claim.
 *
 * Format: `${base64url(JSON.stringify(claims))}.${base64url(hmacSha256)}`.
 * HMAC covers the encoded payload segment byte-for-byte. Verification uses
 * `crypto.timingSafeEqual`; a malformed, tampered, expired or wrong-version
 * token is `null` (the caller turns that into a `connect_error`).
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { config } from '../../config'
import {
  LIVE_TOKEN_TTL_SECONDS,
  liveMatchTypeSchema,
  liveRoleSchema,
  type LiveMatchType,
  type LiveRole,
  type LiveTokenClaims,
} from '../../../shared/live-v2'

/** Runtime guard for the signed claims object (`strictObject`: no smuggling). */
export const liveTokenClaimsSchema = z.strictObject({
  /** Token format version; v1 had no token at all. */
  v: z.literal(2),
  matchId: z.number().int().positive(),
  type: liveMatchTypeSchema,
  role: liveRoleSchema,
  /** 1..5, only present for `juri` tokens (the judge number the screen owns). */
  judgeNo: z.number().int().min(1).max(5).optional(),
  /** Unix epoch seconds. */
  exp: z.number().int().positive(),
})

/** What the token endpoint / tests put into a token (server-owned `v`/`exp`). */
export interface MintLiveTokenInput {
  matchId: number
  type: LiveMatchType
  role: LiveRole
  /** Required for `juri`; ignored/omitted for the other roles. */
  judgeNo?: number
}

export interface MintLiveTokenOptions {
  /** Injectable clock (epoch ms). Defaults to `Date.now()`. */
  now?: number
  /** Override the 8 h lifetime (tests only). */
  ttlSeconds?: number
}

/** A freshly minted token plus the exact claims it carries. */
export interface MintedLiveToken {
  token: string
  claims: LiveTokenClaims
  /** `claims.exp` in unix epoch seconds. */
  expiresAt: number
}

/** Base64url (RFC 4648 §5, no padding) of a UTF-8 string. */
function encodeSegment(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url')
}

/**
 * Decode one base64url segment, or `null` when it is not canonical base64url.
 * The charset guard keeps `Buffer.from(..., 'base64url')` from silently
 * dropping invalid characters (which would make two different tokens verify the
 * same signature).
 */
function decodeSegment(segment: string): string | null {
  if (segment === '' || !/^[A-Za-z0-9_-]+$/.test(segment)) return null
  try {
    const text = Buffer.from(segment, 'base64url').toString('utf8')
    return text === '' ? null : text
  } catch {
    return null
  }
}

/** HMAC-SHA256 of the encoded payload segment, base64url encoded. */
export function signLiveTokenPayload(payloadSegment: string, secret: string = config.appKey): string {
  return createHmac('sha256', secret).update(payloadSegment, 'utf8').digest('base64url')
}

/**
 * Mint a `/live` token.
 *
 * `judgeNo` is only carried for `juri` (the token route drops it for every
 * other role); the claims are validated before signing so an out-of-range
 * judge number cannot be minted.
 */
export function mintLiveToken(
  input: MintLiveTokenInput,
  options: MintLiveTokenOptions = {},
): MintedLiveToken {
  const now = options.now ?? Date.now()
  const ttlSeconds = options.ttlSeconds ?? LIVE_TOKEN_TTL_SECONDS
  const exp = Math.floor(now / 1000) + Math.max(0, Math.trunc(ttlSeconds))

  const claims: LiveTokenClaims = {
    v: 2,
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

/**
 * Verify a token and return its claims, or `null` when the token is malformed,
 * tampered with, expired or not a v2 token.
 *
 * Signature comparison is constant-time; the payload is parsed only after the
 * signature is accepted.
 */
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
