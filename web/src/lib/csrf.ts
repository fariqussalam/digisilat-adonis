/**
 * CSRF token cache shared by every write path.
 *
 * The token is paired with the signed `csrf-secret` cookie, so it stays valid
 * for the cookie's lifetime. Concurrent callers share one in-flight request;
 * a 403 forces a fresh token on the next attempt.
 *
 * Kept separate from `mutations.ts` so the typed API client and the remaining
 * legacy form helpers use exactly one cache (never two tokens on one page).
 */
import { CSRF_ENDPOINT } from '../api'

let cachedToken: string | null = null
let pending: Promise<string> | null = null

export async function getCsrfToken(force = false): Promise<string> {
  if (cachedToken && !force) return cachedToken
  if (pending && !force) return pending

  pending = (async () => {
    const response = await fetch(CSRF_ENDPOINT, { headers: { accept: 'application/json' } })
    if (!response.ok) {
      throw new Error(`Gagal memuat token keamanan (HTTP ${response.status}).`)
    }
    const payload = (await response.json()) as { data?: { token?: string } }
    const token = payload.data?.token
    if (!token) throw new Error('Respons token keamanan tidak valid.')
    cachedToken = token
    return token
  })()

  try {
    return await pending
  } finally {
    pending = null
  }
}

export function resetCsrfToken(): void {
  cachedToken = null
}
