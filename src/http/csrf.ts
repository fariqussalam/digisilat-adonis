/**
 * CSRF double-submit protection — parity with Adonis shield's behaviour.
 *
 * Legacy (`config/shield.js`): enabled globally for POST/PUT/DELETE, token in
 * the hidden `_csrf` field (all 16 forms) or the `x-csrf-token` header (jQuery
 * call sites), 403 (`E_INVALID_CSRF_TOKEN`) on failure. The legacy session was
 * never written, so shield's token had a per-session lifetime; the rewrite uses
 * a signed cookie holding the CSRF secret (plan D6 / §5):
 *
 *   Set-Cookie: csrf-secret=<secret>.<HMAC-SHA256(secret, APP_KEY)>; ...
 *   form field: _csrf=<secret>          header: x-csrf-token: <secret>
 *
 * Practical consequences (documented, not accidental):
 * - the cookie is JS-readable (`data-csrf` already exposes the token in the
 *   markup; `HttpOnly` would not add protection to a double-submit scheme and
 *   would diverge from shield's cookie options),
 * - GET requests never require a token (legacy behaviour); the 9 state-changing
 *   GET routes are protected by the same-origin guard instead (`guards.ts`).
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { config } from '../config'
import { parseCookies, serializeCookie } from './cookies'

export const CSRF_COOKIE_NAME = config.session.csrfCookieName
export const CSRF_FIELD_NAME = config.session.csrfFieldName
export const CSRF_HEADER_NAME = config.session.csrfHeaderName

const encoder = new TextEncoder()

function hmac(secret: string): string {
  return createHmac('sha256', config.appKey).update(secret).digest('hex')
}

/** Constant-time string comparison (avoids leaking token prefixes). */
function constantTimeEqual(a: string, b: string): boolean {
  const left = encoder.encode(a)
  const right = encoder.encode(b)
  if (left.byteLength !== right.byteLength) return false
  try {
    return timingSafeEqual(left, right)
  } catch {
    return false
  }
}

/** A fresh 128-bit CSRF secret (hex, cookie-safe). */
export function createCsrfSecret(): string {
  return randomBytes(16).toString('hex')
}

/** `<secret>.<signature>` as stored in the signed cookie. */
export function signCsrfSecret(secret: string): string {
  return `${secret}.${hmac(secret)}`
}

/**
 * Verify the HMAC on a cookie value and return the secret, or null when the
 * cookie is missing/tampered/in the legacy unsigned format.
 */
export function verifyCsrfCookie(value: string | null | undefined): string | null {
  if (!value) return null
  const dot = value.lastIndexOf('.')
  if (dot <= 0 || dot === value.length - 1) return null
  const secret = value.slice(0, dot)
  const signature = value.slice(dot + 1)
  return constantTimeEqual(signature, hmac(secret)) ? secret : null
}

export interface CsrfState {
  /** Raw secret exposed to the views (`csrfToken`) and the forms (`_csrf`). */
  readonly secret: string
  /** True when the request arrived without a valid cookie. */
  readonly isNew: boolean
  /** `Set-Cookie` value to send when `isNew` is true. */
  readonly cookie: string | null
}

/**
 * Read the CSRF secret from cookies, minting a new one when it is absent or
 * its signature is invalid. Mirrors shield's 2h cookie lifetime.
 */
export function readCsrfState(cookies: Record<string, string>): CsrfState {
  const existing = verifyCsrfCookie(cookies[CSRF_COOKIE_NAME])
  if (existing) {
    return { secret: existing, isNew: false, cookie: null }
  }

  const secret = createCsrfSecret()
  return {
    secret,
    isNew: true,
    cookie: serializeCookie(CSRF_COOKIE_NAME, signCsrfSecret(secret), {
      maxAge: config.session.maxAgeSeconds,
      path: '/',
      sameSite: 'Lax',
    }),
  }
}

/** Token submitted with the request: header first, then the `_csrf` field. */
export function extractCsrfToken(request: Request, rawBody: Record<string, unknown>): string | null {
  const header = request.headers.get(CSRF_HEADER_NAME)
  if (header) return header.trim()

  const field = rawBody[CSRF_FIELD_NAME]
  if (typeof field === 'string') return field.trim()
  if (Array.isArray(field)) {
    const first = field.find((value) => typeof value === 'string')
    if (typeof first === 'string') return first.trim()
  }

  return null
}

/** Double-submit comparison: submitted token must equal the cookie secret. */
export function verifyCsrfToken(secret: string, submitted: string | null): boolean {
  if (!submitted) return false
  return constantTimeEqual(secret, submitted)
}

/** Convenience for tests/ops: parse a Cookie header into the CSRF state. */
export function csrfStateFromCookieHeader(header: string | null): CsrfState {
  return readCsrfState(parseCookies(header))
}
