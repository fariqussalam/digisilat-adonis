/**
 * Minimal cookie plumbing (no session driver — the legacy session was never
 * written; the only cookie the app needs is the signed CSRF secret, see
 * `csrf.ts`). Mirrors the legacy `config/app.js` cookie defaults where they are
 * observable: `path=/`, `sameSite=Lax` for the CSRF cookie (plan D6).
 */

export interface SetCookieOptions {
  /** Seconds; omitted -> browser-session cookie. */
  maxAge?: number
  path?: string
  /** `Lax` (default), `Strict` or `None`. */
  sameSite?: 'Lax' | 'Strict' | 'None'
  httpOnly?: boolean
  secure?: boolean
  domain?: string
}

/** Parse a `Cookie:` header into a name -> value map (last value wins). */
export function parseCookies(header: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!header) return out

  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const name = part.slice(0, eq).trim()
    if (!name) continue
    let value = part.slice(eq + 1).trim()
    // Cookies may be quoted; the legacy app never quotes but browsers echo them.
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1)
    }
    try {
      value = decodeURIComponent(value)
    } catch {
      // Keep the raw value when it is not valid percent-encoding.
    }
    out[name] = value
  }

  return out
}

const UNSAFE_COOKIE_CHARS = /[\r\n;]/

/** Serialise one `Set-Cookie` header value. */
export function serializeCookie(name: string, value: string, options: SetCookieOptions = {}): string {
  if (!name || UNSAFE_COOKIE_CHARS.test(name)) throw new Error(`Invalid cookie name: ${name}`)
  if (UNSAFE_COOKIE_CHARS.test(value)) throw new Error(`Invalid cookie value for ${name}`)

  const parts = [`${name}=${encodeURIComponent(value)}`]
  parts.push(`Path=${options.path ?? '/'}`)
  if (options.maxAge !== undefined) parts.push(`Max-Age=${Math.trunc(options.maxAge)}`)
  if (options.domain) parts.push(`Domain=${options.domain}`)
  parts.push(`SameSite=${options.sameSite ?? 'Lax'}`)
  if (options.httpOnly) parts.push('HttpOnly')
  if (options.secure) parts.push('Secure')
  return parts.join('; ')
}
