/**
 * Static asset contract (docs/audit/07-assets-io-ops.md §6.1).
 *
 * The UI is frozen, so the URL space and content types are load-bearing:
 * `/css/app.css`, `/js/app.js`, `/lib/...`, `/pertandingan/...`, `/uploads/...`,
 * `/template-bagan.json`, `/img/...` must keep working with legacy headers.
 * `/favicon.ico` must keep 404ing (it never existed at the public root).
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { startTestServer, type TestServer } from './helpers'

let server: TestServer

beforeAll(async () => {
  server = await startTestServer()
})

afterAll(async () => {
  await server.started.stop()
})

describe('static assets', () => {
  it('serves /css/app.css as text/css with legacy cache headers', async () => {
    const response = await fetch(`${server.baseUrl}/css/app.css`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toMatch(/^text\/css/)
    expect(response.headers.get('cache-control')).toContain('max-age=0')
    expect(response.headers.get('etag')).toMatch(/^W\//)
    expect(response.headers.get('last-modified')).not.toBeNull()
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(1000)
  })

  it('serves /js/app.js as application/javascript (mime@1.4.1, not text/javascript)', async () => {
    const response = await fetch(`${server.baseUrl}/js/app.js`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toMatch(/^application\/javascript/)
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(1000)
  })

  it('serves the live-scoring /pertandingan tree, lib, json and img assets', async () => {
    const expectations: Array<[string, string]> = [
      ['/pertandingan/socket.io.min.js', 'application/javascript'],
      ['/lib/jquery-3.5.1.min.js', 'application/javascript'],
      ['/template-bagan.json', 'application/json'],
      ['/img/icons/icon-48x48.png', 'image/png'],
    ]
    for (const [path, contentType] of expectations) {
      const response = await fetch(`${server.baseUrl}${path}`)
      expect({ path, status: response.status }).toEqual({ path, status: 200 })
      expect({ path, contentType: response.headers.get('content-type')?.split(';')[0] }).toEqual({
        path,
        contentType,
      })
    }
  })

  it('serves /uploads/<file> from the legacy uploads root (incl. names with spaces)', async () => {
    const png = await fetch(`${server.baseUrl}/uploads/logo_1_Pra_Porda_2021.png`)
    expect(png.status).toBe(200)
    expect(png.headers.get('content-type')).toMatch(/^image\/png/)

    const spacedName = '87twggCUYarZHxdZhCpmpJ-times square custom wallpapers cityscapes times square.jpg'
    const spaced = await fetch(`${server.baseUrl}/uploads/${encodeURIComponent(spacedName)}`)
    expect(spaced.status).toBe(200)
    expect(spaced.headers.get('content-type')).toMatch(/^image\/jpeg/)
  })

  it('supports HEAD with the same headers and no body', async () => {
    const get = await fetch(`${server.baseUrl}/css/app.css`)
    const head = await fetch(`${server.baseUrl}/css/app.css`, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-type')).toBe(get.headers.get('content-type'))
    expect(head.headers.get('content-length')).toBe(get.headers.get('content-length'))
    expect(await head.text()).toBe('')
  })

  it('honours If-None-Match with a 304', async () => {
    const first = await fetch(`${server.baseUrl}/css/app.css`)
    const etag = first.headers.get('etag')
    expect(etag).not.toBeNull()

    const conditional = await fetch(`${server.baseUrl}/css/app.css`, {
      headers: { 'if-none-match': etag as string },
    })
    expect(conditional.status).toBe(304)
    expect(await conditional.text()).toBe('')
  })

  it('does not fall back to extensions (/css/app is a 404)', async () => {
    const response = await fetch(`${server.baseUrl}/css/app`)
    expect(response.status).toBe(404)
  })

  it('404s /favicon.ico exactly like legacy', async () => {
    const response = await fetch(`${server.baseUrl}/favicon.ico`)
    expect(response.status).toBe(404)
  })

  it('refuses dotfiles, traversal and encoded separators', async () => {
    for (const path of [
      '/.env',
      '/package.json',
      '/lib/odometer-master/.gitignore',
      '/%2e%2e/package.json',
      '/css/..%2fpackage.json',
      '/uploads/..%2f..%2fpackage.json',
    ]) {
      const response = await fetch(`${server.baseUrl}${path}`)
      expect({ path, status: response.status }).toEqual({ path, status: 404 })
    }
  })
})
