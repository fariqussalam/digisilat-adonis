/**
 * Realtime v2 token provider — `GET /api/turnamen/:tid/live/token` plus a per-key cache.
 *
 * The token endpoint mints a capability token for one `(type, matchId, role,
 * judgeNo)` tuple. Tokens live 8 h; the provider keeps one cached entry per key
 * and refetches when less than 5 minutes remain (or when `force` is set, which
 * the socket uses when a reconnect handshake is rejected).
 *
 * No React, no socket.io: the cache is a plain module-level Map so every screen
 * on the page shares it. Injections (`fetchImpl`, `now`) keep it testable.
 */
import {
  liveTokenPath,
  liveTokenResponseSchema,
  type LiveMatchType,
  type LiveRole,
  type LiveTokenResponse,
} from '@shared/live-v2'

/** Refresh the cached token when fewer than this many seconds remain. */
export const LIVE_TOKEN_REFRESH_MARGIN_SECONDS = 5 * 60

/** Cache key parts for one live screen capability. */
export interface LiveTokenKey {
  /** Tournament the match belongs to (the token route is scoped to it). */
  tournamentId: number
  type: LiveMatchType
  matchId: number
  role: LiveRole
  /** 1..5 for `juri`; omitted for every other role. */
  judgeNo?: number
}

export interface LiveTokenFetchOptions {
  fetchImpl?: typeof fetch
  now?: () => number
}

export interface GetLiveTokenOptions extends LiveTokenFetchOptions {
  /** Ignore the cached token and mint a fresh one. */
  force?: boolean
}

export interface LiveTokenProvider {
  get: (key: LiveTokenKey, options?: GetLiveTokenOptions) => Promise<LiveTokenResponse>
  /** Cached response (possibly inside the refresh margin), or `null`. */
  peek: (key: LiveTokenKey) => LiveTokenResponse | null
  /** Drop one key's cached token, or every key when omitted. */
  invalidate: (key?: LiveTokenKey) => void
}

/** Stable cache key; `judgeNo` is part of identity for judges. */
export function liveTokenCacheKey(key: LiveTokenKey): string {
  return `${key.tournamentId}:${key.type}:${key.matchId}:${key.role}:${key.judgeNo ?? ''}`
}

/** Request URL for a token (query parameters per docs/REALTIME_V2.md §2). */
export function liveTokenUrl(key: LiveTokenKey): string {
  const query = new URLSearchParams({
    type: key.type,
    matchId: String(key.matchId),
    role: key.role,
  })
  if (key.judgeNo !== undefined) query.set('judgeNo', String(key.judgeNo))
  return `${liveTokenPath(key.tournamentId)}?${query.toString()}`
}

/** `expiresAt` is epoch seconds in the contract; tolerate epoch ms too. */
function expiresAtMs(response: LiveTokenResponse): number {
  return response.expiresAt > 1e12 ? response.expiresAt : response.expiresAt * 1000
}

function fetchToken(
  key: LiveTokenKey,
  fetchImpl: typeof fetch,
): Promise<LiveTokenResponse> {
  return fetchImpl(liveTokenUrl(key), {
    method: 'GET',
    headers: { accept: 'application/json' },
    credentials: 'same-origin',
  }).then(async (response) => {
    if (!response.ok) {
      throw new Error(`GET ${liveTokenPath(key.tournamentId)} failed with ${response.status}`)
    }
    const body: unknown = await response.json()
    // Every API read result is wrapped in the standard
    // `{ data }` success envelope (`shared/http.ts`), so unwrap it before
    // validating. Accepting a bare payload too keeps the client usable against
    // a hand-rolled route in tests.
    const candidate =
      body !== null && typeof body === 'object' && 'data' in body
        ? (body as { data: unknown }).data
        : body
    const parsed = liveTokenResponseSchema.safeParse(candidate)
    if (!parsed.success) {
      throw new Error(`invalid live token response: ${parsed.error.message}`)
    }
    return parsed.data
  })
}

/** Build an isolated token cache (the app shares one via `liveTokenProvider`). */
export function createLiveTokenProvider(options: LiveTokenFetchOptions = {}): LiveTokenProvider {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis)
  const now = options.now ?? (() => Date.now())
  const refreshMarginMs = LIVE_TOKEN_REFRESH_MARGIN_SECONDS * 1000

  const cache = new Map<string, { response: LiveTokenResponse; expiresAtMs: number }>()
  const pending = new Map<string, Promise<LiveTokenResponse>>()

  function get(key: LiveTokenKey, getOptions: GetLiveTokenOptions = {}): Promise<LiveTokenResponse> {
    const cacheKey = liveTokenCacheKey(key)
    const cached = cache.get(cacheKey)

    if (
      getOptions.force !== true &&
      cached !== undefined &&
      cached.expiresAtMs - now() >= refreshMarginMs
    ) {
      return Promise.resolve(cached.response)
    }
    if (getOptions.force !== true) {
      const inFlight = pending.get(cacheKey)
      if (inFlight !== undefined) return inFlight
    }

    const request = fetchToken(key, fetchImpl)
      .then((response) => {
        cache.set(cacheKey, {
          response,
          expiresAtMs: expiresAtMs(response),
        })
        return response
      })
      .catch((cause: unknown) => {
        // Inside the refresh margin the old token is still valid for a few
        // minutes; a failed refresh should not take a working screen down.
        if (cached !== undefined && cached.expiresAtMs > now()) return cached.response
        throw cause
      })
      .finally(() => {
        pending.delete(cacheKey)
      })

    pending.set(cacheKey, request)
    return request
  }

  return {
    get,
    peek: (key) => cache.get(liveTokenCacheKey(key))?.response ?? null,
    invalidate: (key) => {
      if (key === undefined) {
        cache.clear()
        return
      }
      cache.delete(liveTokenCacheKey(key))
    },
  }
}

/** Shared provider used by the hooks (module-level cache per page). */
export const liveTokenProvider: LiveTokenProvider = createLiveTokenProvider()

/** Convenience wrapper around the shared provider. */
export function getLiveToken(
  key: LiveTokenKey,
  options?: GetLiveTokenOptions,
): Promise<LiveTokenResponse> {
  return liveTokenProvider.get(key, options)
}
