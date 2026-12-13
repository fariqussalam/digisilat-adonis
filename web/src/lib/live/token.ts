import { liveTokenPath, type LiveMatchType, type LiveRole, type LiveTokenResponse } from '@shared/realtime'
import { api } from '../eden'

const LIVE_TOKEN_REFRESH_MARGIN_SECONDS = 5 * 60

export interface LiveTokenKey {
  tournamentId: number
  type: LiveMatchType
  matchId: number
  role: LiveRole
  judgeNo?: number
}

interface LiveTokenProviderOptions {
  now?: () => number
}

interface GetLiveTokenOptions {
  force?: boolean
}

interface LiveTokenProvider {
  get: (key: LiveTokenKey, options?: GetLiveTokenOptions) => Promise<LiveTokenResponse>
  peek: (key: LiveTokenKey) => LiveTokenResponse | null
  invalidate: (key?: LiveTokenKey) => void
}

function liveTokenCacheKey(key: LiveTokenKey): string {
  return `${key.tournamentId}:${key.type}:${key.matchId}:${key.role}:${key.judgeNo ?? ''}`
}

function expiresAtMs(response: LiveTokenResponse): number {
  return response.expiresAt > 1e12 ? response.expiresAt : response.expiresAt * 1000
}

async function fetchToken(key: LiveTokenKey): Promise<LiveTokenResponse> {
  const { data, error, status } = await api.turnamen({ tid: key.tournamentId }).live.token.get({
    query: {
      type: key.type,
      matchId: key.matchId,
      role: key.role,
      judgeNo: key.judgeNo,
    },
  })
  if (error !== null) throw new Error(`GET ${liveTokenPath(key.tournamentId)} failed with ${status}`)
  return data.data
}

function createLiveTokenProvider(options: LiveTokenProviderOptions = {}): LiveTokenProvider {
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

const liveTokenProvider: LiveTokenProvider = createLiveTokenProvider()

export function getLiveToken(
  key: LiveTokenKey,
  options?: GetLiveTokenOptions,
): Promise<LiveTokenResponse> {
  return liveTokenProvider.get(key, options)
}
