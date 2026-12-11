/**
 * Elysia app surface: server-side manifest mounting, the React SPA shell for
 * page GETs, 404s, the shield headers and the handler-registry seam.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { isMountedRoute, registerHandler } from '../../src/app'
import { isReactOwnedPath } from '../../src/http/react-manifest'
import { SECURITY_HEADERS } from '../../src/http/response'
import { routes } from '../../src/routes/manifest'
import { WEB_DIST } from '../../src/web-serve'
import { bootstrapCsrf, formPost, startTestServer, type TestServer } from './helpers'

const INDEX_HTML = join(WEB_DIST, 'index.html')

/** Fill `:param` segments with a representative value. */
function samplePath(path: string): string {
  return path.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, '1')
}

/** Missing build is a documented 503; a built SPA returns the shell bytes. */
async function expectSpaShell(response: Response): Promise<void> {
  if (!existsSync(INDEX_HTML)) {
    expect(response.status).toBe(503)
    expect(await response.text()).toContain('React app not built')
    return
  }
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(
    new Uint8Array(await Bun.file(INDEX_HTML).arrayBuffer()),
  )
}

let server: TestServer

beforeAll(async () => {
  server = await startTestServer()
})

afterAll(async () => {
  await server.started.stop()
})

describe('GET page routes', () => {
  it('serves the React SPA shell for every page URL', async () => {
    for (const path of [
      '/',
      '/tournament',
      '/kategori',
      '/peserta/tanding',
      '/undian/bagan',
      '/pertandingan/jadwal/tanding',
      '/tanding/gelanggang/1',
      '/seni/pool/1/juri',
    ]) {
      await expectSpaShell(await fetch(`${server.baseUrl}${path}`))
    }
  })
})

describe('security headers', () => {
  it('sends the shield headers on pages and no CSP', async () => {
    const response = await fetch(`${server.baseUrl}/`)
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      expect({ name, value: response.headers.get(name) }).toEqual({ name, value })
    }
    expect(response.headers.get('content-security-policy')).toBeNull()
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('sends the shield headers on static assets, 404s and CSRF rejections', async () => {
    const responses = [
      await fetch(`${server.baseUrl}/css/app.css`),
      await fetch(`${server.baseUrl}/missing-page`),
      await fetch(`${server.baseUrl}/tournament/delete`, { method: 'POST' }),
    ]
    for (const response of responses) {
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
        expect({ status: response.status, name, value: response.headers.get(name) }).toEqual({
          status: response.status,
          name,
          value,
        })
      }
    }
  })
})

describe('startServer', () => {
  it('returns both the Bun server and the Elysia app', () => {
    expect(server.started.server).toBeDefined()
    expect(server.started.app).toBeDefined()
    expect(server.started.server.port).toBeGreaterThan(0)
  })

  it('routes /socket.io/ away from Elysia (501 when the engine is disabled)', async () => {
    const response = await fetch(`${server.baseUrl}/socket.io/?EIO=4&transport=polling`)
    expect(response.status).toBe(501)
    expect(await response.text()).toContain('Socket.IO')
    // No shield headers required here, but the HTTP app must not render a page.
    expect(response.headers.get('content-type')).toMatch(/^text\/plain/)
  })
})

describe('route table', () => {
  it('keeps all 73 manifest routes but mounts only the server-side ones', () => {
    expect(routes.length).toBe(73)

    const reactPages = routes.filter(
      (route) => route.method === 'GET' && isReactOwnedPath(samplePath(route.path), 'all'),
    )
    expect(reactPages.length).toBeGreaterThanOrEqual(25)
    expect(routes.filter(isMountedRoute).length).toBe(routes.length - reactPages.length)
    for (const route of reactPages) expect(isMountedRoute(route)).toBe(false)
  })

  it('404s unknown routes with the legacy HTML content type', async () => {
    const response = await fetch(`${server.baseUrl}/definitely/not/a/route`)
    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
  })

  it('404s a known path with the wrong method (legacy router parity)', async () => {
    const response = await fetch(`${server.baseUrl}/tournament/delete`)
    expect(response.status).toBe(404)
  })

  it('404s HEAD on app routes (legacy registered GET/POST only; prevents HEAD-driven mutations)', async () => {
    for (const path of ['/', '/tournament', '/undian/lock?id=1']) {
      const response = await fetch(`${server.baseUrl}${path}`, { method: 'HEAD' })
      expect({ path, status: response.status }).toEqual({ path, status: 404 })
    }
  })

  it('404s an unknown POST path before CSRF (legacy router runs first)', async () => {
    const response = await fetch(`${server.baseUrl}/definitely/not/a/route`, { method: 'POST' })
    expect(response.status).toBe(404)
  })

  it('answers 501 naming the missing Controller.action (phases fill this in)', async () => {
    const { token, cookie } = await bootstrapCsrf(server.baseUrl)
    const response = await formPost(
      server.baseUrl,
      '/tournament/delete',
      { id: '1', _csrf: token },
      { cookie },
    )

    if (response.status === 501) {
      expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8')
      expect(await response.text()).toContain('TournamentController.delete')
    } else {
      // The admin phase has landed a real handler: it must redirect.
      expect([200, 302]).toContain(response.status)
    }
  })
})

describe('handler registry seam', () => {
  it('redirects through ctx.redirect with a 302 and Location header', async () => {
    registerHandler('KategoriController.manualUpdateKategori', (ctx) => ctx.redirect('/kategori'))

    const response = await fetch(`${server.baseUrl}/kategori-seni/manual-update`, { redirect: 'manual' })
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/kategori')
  })

  it('mirrors response.route(name, params) as a 302', async () => {
    registerHandler('KategoriController.manualUpdateKategori', (ctx) =>
      ctx.route('KategoriController.editSeni', { id: 7 }),
    )

    const response = await fetch(`${server.baseUrl}/kategori-seni/manual-update`, { redirect: 'manual' })
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/kategori-seni/edit/7')
  })

  it('turns thrown handler errors into a 500 HTML page (never a crash)', async () => {
    registerHandler('KategoriController.manualUpdateKategori', () => {
      throw new Error('boom from a controller port')
    })
    const response = await fetch(`${server.baseUrl}/kategori-seni/manual-update`)
    expect(response.status).toBe(500)
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
  })

  it('exposes the empty legacy flash bag to handlers', async () => {
    registerHandler('KategoriController.manualUpdateKategori', (ctx) => ctx.json(ctx.flash))
    const response = await fetch(`${server.baseUrl}/kategori-seni/manual-update`)
    expect(await response.json()).toEqual({ message: null, error: null })
  })

  it('normalises plain handler results: JSON gets application/json; charset=utf-8', async () => {
    registerHandler('KategoriController.manualUpdateKategori', (ctx) =>
      ctx.json({ success: true, count: 3 }),
    )

    const response = await fetch(`${server.baseUrl}/kategori-seni/manual-update`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(await response.json()).toEqual({ success: true, count: 3 })
  })

  it('gives handlers the normalised form body, files, query and activeTournament', async () => {
    registerHandler('TournamentController.activate', (ctx) => {
      return ctx.json({
        empty: ctx.body['kosong'],
        repeated: ctx.body['nama'],
        arrayBracket: ctx.body['kelas'],
        querystring: ctx.query['kelas'],
        hasTournamentValue: ctx.activeTournament === null || typeof ctx.activeTournament === 'object',
        url: ctx.url,
        method: ctx.method,
      })
    })

    const { token, cookie } = await bootstrapCsrf(server.baseUrl)
    const response = await formPost(
      server.baseUrl,
      '/tournament/activate?kelas=3',
      { kosong: '', 'nama[]': 'a', 'kelas[]': '1', _csrf: token },
      { cookie },
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      empty: null,
      repeated: ['a'],
      arrayBracket: ['1'],
      querystring: '3',
      hasTournamentValue: true,
      url: '/tournament/activate?kelas=3',
      method: 'POST',
    })
  })
})
