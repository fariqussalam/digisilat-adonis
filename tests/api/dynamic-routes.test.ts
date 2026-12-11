/**
 * `/api/v2` router contract: static-first matching, `:param` capture and a
 * duplicate-free route table. Page workstreams add endpoints in their own area
 * module, so these guards run over the assembled table.
 */
import { describe, expect, it } from 'bun:test'
import { matchApiPath, ROUTES, type ApiRoute } from '../../src/api/index'

const table: readonly ApiRoute[] = [
  { path: '/api/v2/screens/tanding/gelanggang/:nomor', methods: { GET: () => null } },
  { path: '/api/v2/screens/tanding/gelanggang/:nomor/:halaman', methods: { GET: () => null } },
  { path: '/api/v2/screens/tanding/list', methods: { GET: () => null } },
  { path: '/api/v2/csrf', methods: { GET: () => null } },
]

describe('matchApiPath', () => {
  it('matches static paths exactly', () => {
    const match = matchApiPath('/api/v2/csrf', table)
    expect(match?.route.path).toBe('/api/v2/csrf')
    expect(match?.params).toEqual({})
  })

  it('captures and decodes :params', () => {
    const one = matchApiPath('/api/v2/screens/tanding/gelanggang/7', table)
    expect(one?.route.path).toBe('/api/v2/screens/tanding/gelanggang/:nomor')
    expect(one?.params).toEqual({ nomor: '7' })

    const two = matchApiPath('/api/v2/screens/tanding/gelanggang/7/juri', table)
    expect(two?.route.path).toBe('/api/v2/screens/tanding/gelanggang/:nomor/:halaman')
    expect(two?.params).toEqual({ nomor: '7', halaman: 'juri' })

    const encoded = matchApiPath('/api/v2/screens/tanding/gelanggang/a%20b', table)
    expect(encoded?.params).toEqual({ nomor: 'a b' })
  })

  it('prefers the first matching route', () => {
    const match = matchApiPath('/api/v2/screens/tanding/list', table)
    expect(match?.route.path).toBe('/api/v2/screens/tanding/list')
  })

  it('returns null for unknown paths and wrong segment counts', () => {
    expect(matchApiPath('/api/v2/nope', table)).toBeNull()
    expect(matchApiPath('/api/v2/screens/tanding/gelanggang', table)).toBeNull()
    expect(matchApiPath('/api/v2/screens/tanding/gelanggang/1/2/3', table)).toBeNull()
  })
})

describe('assembled /api/v2 route table', () => {
  it('has no duplicate path + method entries', () => {
    const seen = new Set<string>()
    for (const route of ROUTES) {
      for (const method of Object.keys(route.methods)) {
        const key = `${method} ${route.path}`
        expect({ key, duplicate: seen.has(key) }).toEqual({ key, duplicate: false })
        seen.add(key)
      }
    }
  })

  it('only exposes /api/v2 paths', () => {
    for (const route of ROUTES) {
      expect(route.path.startsWith('/api/v2/')).toBe(true)
    }
  })
})
