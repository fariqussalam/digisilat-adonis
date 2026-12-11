/**
 * CSRF + same-origin contract (docs/audit/01-http-routes.md §3, §13.5, plan D6).
 *
 * - POST routes require the double-submit token (`_csrf` field or
 *   `x-csrf-token` header) and fail with 403 when absent/tampered.
 * - A valid token reaches the route handler; while a controller phase has not
 *   landed yet the registry answers `501 Not Implemented` (never a 500).
 * - The nine state-changing GET routes reject cross-site requests with 403.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { bootstrapCsrf, formPost, startTestServer, type TestServer } from './helpers'

let server: TestServer

beforeAll(async () => {
  server = await startTestServer()
})

afterAll(async () => {
  await server.started.stop()
})

/** The route may be implemented by a later phase; either way it must not 403. */
function expectReachedHandler(status: number): void {
  expect([200, 302, 501]).toContain(status)
}

describe('CSRF', () => {
  it('GET /api/v2/csrf returns a token and sets the signed csrf-secret cookie', async () => {
    const { token, cookie, response } = await bootstrapCsrf(server.baseUrl)
    expect(token).toMatch(/^[0-9a-f]{32}$/)
    expect(cookie).toContain('csrf-secret=')
    // <secret>.<hmac-sha256-hex>
    expect(cookie).toMatch(/csrf-secret=[0-9a-f]{32}\.[0-9a-f]{64}/)
    expect(response.headers.getSetCookie?.().length ?? 1).toBeGreaterThan(0)
  })

  it('rejects POST /tournament/delete without a token (403)', async () => {
    const response = await formPost(server.baseUrl, '/tournament/delete', { id: '1' })
    expect(response.status).toBe(403)
    expect(response.headers.get('content-type')).toMatch(/^text\/html/)
  })

  it('rejects a token that is not backed by a signed cookie (403)', async () => {
    const forged = await formPost(server.baseUrl, '/tournament/delete', {
      id: '1',
      _csrf: 'deadbeefdeadbeefdeadbeefdeadbeef',
    })
    expect(forged.status).toBe(403)
  })

  it('accepts the token from the _csrf form field', async () => {
    const { token, cookie } = await bootstrapCsrf(server.baseUrl)
    const response = await formPost(
      server.baseUrl,
      '/tournament/delete',
      { id: '1', _csrf: token },
      { cookie },
    )
    expectReachedHandler(response.status)
  })

  it('accepts the token from the x-csrf-token header (legacy jQuery callers)', async () => {
    const { token, cookie } = await bootstrapCsrf(server.baseUrl)
    const response = await formPost(server.baseUrl, '/tournament/delete', { id: '1' }, {
      cookie,
      'x-csrf-token': token,
    })
    expectReachedHandler(response.status)
  })

  it('rejects a tampered signed cookie even when the token matches its secret', async () => {
    const { token, cookie } = await bootstrapCsrf(server.baseUrl)
    const [name, value] = cookie.split('=')
    const secret = value.slice(0, value.indexOf('.'))
    const tampered = `${name}=${secret}.${'0'.repeat(64)}`
    const response = await formPost(server.baseUrl, '/tournament/delete', { id: '1', _csrf: token }, { cookie: tampered })
    expect(response.status).toBe(403)
  })
})

describe('same-origin guard for GET-side-effect routes', () => {
  const guardedPaths = [
    '/undian/lock?id=1',
    '/kategori-seni/delete/1',
    '/pertandingan/generate-jadwal',
    '/pertandingan/generate-jadwal-seni',
    '/pertandingan/jadwal/reset-gelanggang',
    '/pertandingan/jadwal/reset-pool',
    '/pertandingan/jadwal/reset-penampil',
    '/tournament/seed/1',
    '/tournament/delete-data',
  ]

  it('rejects cross-site Sec-Fetch-Site on every guarded route', async () => {
    for (const path of guardedPaths) {
      const response = await fetch(`${server.baseUrl}${path}`, {
        headers: { 'sec-fetch-site': 'cross-site' },
      })
      expect({ path, status: response.status }).toEqual({ path, status: 403 })
    }
  })

  it('rejects a foreign Origin / Referer', async () => {
    const foreignOrigin = await fetch(`${server.baseUrl}/undian/lock?id=1`, {
      headers: { origin: 'https://evil.example' },
    })
    expect(foreignOrigin.status).toBe(403)

    const foreignReferer = await fetch(`${server.baseUrl}/undian/lock?id=1`, {
      headers: { referer: 'https://evil.example/page' },
    })
    expect(foreignReferer.status).toBe(403)
  })

  it('allows plain same-origin navigation (Sec-Fetch-Site: same-origin or absent)', async () => {
    const sameOrigin = await fetch(`${server.baseUrl}/undian/lock?id=1`, {
      headers: { 'sec-fetch-site': 'same-origin' },
    })
    expectReachedHandler(sameOrigin.status)

    const legacyLink = await fetch(`${server.baseUrl}/undian/lock?id=1`)
    expectReachedHandler(legacyLink.status)
  })

  it('does not apply the guard to ordinary GET endpoints', async () => {
    const response = await fetch(`${server.baseUrl}/pertandingan/bracket-info?kelas=999999`, {
      headers: { 'sec-fetch-site': 'cross-site' },
    })
    expect(response.status).toBe(404)
  })
})
