/**
 * Client token provider — envelope handling, caching and refresh margin.
 *
 * The `/api/v2` seam wraps handler results in `{ data }`, so this is the guard
 * that keeps every live screen able to mint its `/live` token.
 */
import { describe, expect, it } from 'bun:test'
import {
  createLiveTokenProvider,
  liveTokenUrl,
  type LiveTokenKey,
} from '../../web/src/lib/live/v2/token'

const key: LiveTokenKey = { type: 'tanding', matchId: 13, role: 'juri', judgeNo: 3 }
const NOW = 1_800_000_000_000 // epoch ms

const claims = { matchId: 13, type: 'tanding', role: 'juri', judgeNo: 3 }

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function countingFetch(bodies: unknown[]): { calls: number; fetchImpl: typeof fetch } {
  const state = { calls: 0 }
  const fetchImpl = (async () => {
    const body = bodies[Math.min(state.calls, bodies.length - 1)]
    state.calls += 1
    return response(body)
  }) as unknown as typeof fetch
  return {
    get calls() {
      return state.calls
    },
    fetchImpl,
  }
}

describe('live token provider', () => {
  it('unwraps the standard { data } envelope', async () => {
    const { fetchImpl } = countingFetch([
      { data: { token: 'signed', expiresAt: NOW / 1000 + 3600, claims } },
    ])
    const provider = createLiveTokenProvider({ fetchImpl, now: () => NOW })
    const token = await provider.get(key)
    expect(token.token).toBe('signed')
    expect(token.claims.role).toBe('juri')
  })

  it('also accepts a bare payload (hand-rolled route / test double)', async () => {
    const { fetchImpl } = countingFetch([
      { token: 'bare', expiresAt: NOW / 1000 + 3600, claims },
    ])
    const provider = createLiveTokenProvider({ fetchImpl, now: () => NOW })
    expect((await provider.get(key)).token).toBe('bare')
  })

  it('rejects an invalid payload and surfaces the zod path', async () => {
    const { fetchImpl } = countingFetch([{ data: { token: 'x' } }])
    const provider = createLiveTokenProvider({ fetchImpl, now: () => NOW })
    await expect(provider.get(key)).rejects.toThrow(/invalid live token response/)
  })

  it('rejects a non-2xx response', async () => {
    const fetchImpl = (async () => response({ error: { code: 'UNKNOWN_MATCH' } }, 404)) as unknown as typeof fetch
    const provider = createLiveTokenProvider({ fetchImpl, now: () => NOW })
    await expect(provider.get(key)).rejects.toThrow(/404/)
  })

  it('caches per key and refetches only inside the refresh margin', async () => {
    const state = countingFetch([
      { data: { token: 'first', expiresAt: NOW / 1000 + 3600, claims } },
      { data: { token: 'second', expiresAt: NOW / 1000 + 3600, claims } },
    ])
    const provider = createLiveTokenProvider({ fetchImpl: state.fetchImpl, now: () => NOW })

    expect((await provider.get(key)).token).toBe('first')
    expect((await provider.get(key)).token).toBe('first')
    expect(state.calls).toBe(1)

    // Forced refresh mints a new one.
    expect((await provider.get(key, { force: true })).token).toBe('second')
    expect(state.calls).toBe(2)
    provider.invalidate()
    expect(provider.peek(key)).toBeNull()
  })

  it('refreshes a token that is inside the 5-minute margin', async () => {
    const state = countingFetch([
      { data: { token: 'near-expiry', expiresAt: NOW / 1000 + 60, claims } },
      { data: { token: 'fresh', expiresAt: NOW / 1000 + 3600, claims } },
    ])
    const provider = createLiveTokenProvider({ fetchImpl: state.fetchImpl, now: () => NOW })
    await provider.get(key)
    expect((await provider.get(key)).token).toBe('fresh')
    expect(state.calls).toBe(2)
  })

  it('builds the documented token URL', () => {
    expect(liveTokenUrl(key)).toBe(
      '/api/v2/live/token?type=tanding&matchId=13&role=juri&judgeNo=3',
    )
    expect(liveTokenUrl({ type: 'seni', matchId: 7, role: 'display' })).toBe(
      '/api/v2/live/token?type=seni&matchId=7&role=display',
    )
  })
})
