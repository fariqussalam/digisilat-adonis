/**
 * Realtime v2 token provider — `GET /api/turnamen/:tid/live/token` plus a per-key cache.
 *
 * The token endpoint mints a capability token for one `(type, matchId, role,
 * judgeNo)` tuple. Tokens live 8 h; the provider keeps one cached entry per key
 * and refetches when less than 5 minutes remain (or when `force` is set, which
 * the socket uses when a reconnect handshake is rejected).
 *
 * No React, no socket.io: the cache is a plain module-level Map so every screen
 * on the page shares it. The clock injection (`now`) keeps it testable.
 */
import { liveTokenPath, type LiveMatchType, type LiveRole, type LiveTokenResponse } from '@shared/live-v2'
import { api } from '../../eden'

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

export interface LiveTokenProviderOptions {
  now?: () => number
}

export interface GetLiveTokenOptions {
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

/** `expiresAt` is epoch seconds in the contract; tolerate epoch ms too. */
function expiresAtMs(response: LiveTokenResponse): number {
  return response.expiresAt > 1e12 ? response.expiresAt : response.expiresAt * 1000
}

/**
 * `GET /api/turnamen/:tid/live/token`. `judgeNo` is left out for non-juri roles
 * (Eden drops undefined query values). The failure text stays as it was: the
 * socket hook shows it in the live screen's alert.
 */
async function fetchToken(key: LiveTokenKey): Promise<LiveTokenResponse> {
  const { data, error, status } = await api.turnamen({ tid: key.tournamentId }).live.token.get({
    query: {
      type: key.type,
      matchId: String(key.matchId),
      role: key.role,
      judgeNo: key.judgeNo === undefined ? undefined : String(key.judgeNo),
    },
  })
  if (error !== null) throw new Error(`GET ${liveTokenPath(key.tournamentId)} failed with ${status}`)
  // The route's type also lists its 400/404 `Response`s; those arrive as `error`, so the body is `{ data }`.
  return (data as { data: LiveTokenResponse }).data
}

/** Build an isolated token cache (the app shares one via `liveTokenProvider`). */
export function createLiveTokenProvider(options: LiveTokenProviderOptions = {}): LiveTokenProvider {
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

    const request = fetchToken(key)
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
