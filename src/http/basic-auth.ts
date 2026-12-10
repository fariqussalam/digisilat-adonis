/**
 * Optional HTTP Basic Auth gate.
 *
 * Off by default (legacy had no authentication at all, and adding a login page
 * would change the frozen UI). When `APP_BASIC_AUTH=user:password` is set, every
 * request must carry matching credentials — this is the documented mitigation
 * for exposing the admin to a network without putting a login page in the UI.
 *
 * Uses a constant-time comparison to avoid leaking the credential length through
 * timing, and answers 401 with the standard challenge, which browsers handle
 * with their native dialog (no markup change).
 */
import { config } from '../config'

const CHALLENGE = 'Basic realm="DigiSilat", charset="UTF-8"'

function safeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a)
  const right = new TextEncoder().encode(b)
  if (left.length !== right.length) return false
  let diff = 0
  for (let i = 0; i < left.length; i++) diff |= left[i]! ^ right[i]!
  return diff === 0
}

function decodeBasic(header: string | null): string | null {
  if (!header) return null
  const match = /^Basic\s+(.+)$/i.exec(header.trim())
  if (!match) return null
  try {
    // Buffer is Bun's built-in base64 decoder; `atob` exists at runtime but is
    // not in the Bun type lib used here.
    return Buffer.from(match[1]!, 'base64').toString('utf8')
  } catch {
    return null
  }
}

/** True when the request satisfies the configured gate (or the gate is off). */
export function basicAuthAllows(request: Request, expected = config.basicAuth): boolean {
  if (!expected) return true
  const credentials = decodeBasic(request.headers.get('authorization'))
  if (!credentials) return false
  return safeEqual(credentials, expected)
}

/** 401 response with the Basic challenge (no body, no stack traces). */
export function basicAuthChallenge(): Response {
  return new Response('Unauthorized', {
    status: 401,
    headers: {
      'WWW-Authenticate': CHALLENGE,
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
