/**
 * Unit coverage for the middleware primitives (no server): form normalisation,
 * CSRF signing, same-origin rules and static path resolution.
 */
import { describe, expect, it } from 'bun:test'
import { resolve } from 'node:path'
import {
  createCsrfSecret,
  readCsrfState,
  signCsrfSecret,
  verifyCsrfCookie,
  verifyCsrfToken,
} from '../../src/http/csrf'
import { parseCookies, serializeCookie } from '../../src/http/cookies'
import { isSameOriginRequest } from '../../src/http/guards'
import { contentTypeFor, resolveStaticFile, safeRelativePath } from '../../src/static/index'
import { config } from '../../src/config'

describe('CSRF signed cookie + double submit', () => {
  it('round-trips a signed secret and rejects tampering', () => {
    const secret = createCsrfSecret()
    expect(secret).toMatch(/^[0-9a-f]{32}$/)

    const signed = signCsrfSecret(secret)
    expect(verifyCsrfCookie(signed)).toBe(secret)
    expect(verifyCsrfCookie(`${secret}.${'0'.repeat(64)}`)).toBeNull()
    expect(verifyCsrfCookie(secret)).toBeNull()
    expect(verifyCsrfCookie(undefined)).toBeNull()
  })

  it('reuses a valid cookie and mints a new secret otherwise', () => {
    const secret = createCsrfSecret()
    const cookieHeader = `csrf-secret=${encodeURIComponent(signCsrfSecret(secret))}`
    const reused = readCsrfState(parseCookies(cookieHeader))
    expect(reused.secret).toBe(secret)
    expect(reused.isNew).toBe(false)
    expect(reused.cookie).toBeNull()

    const fresh = readCsrfState({})
    expect(fresh.isNew).toBe(true)
    expect(fresh.cookie).toContain('csrf-secret=')
  })

  it('compares the submitted token in constant time and rejects empty input', () => {
    const secret = createCsrfSecret()
    expect(verifyCsrfToken(secret, secret)).toBe(true)
    expect(verifyCsrfToken(secret, `${secret}x`)).toBe(false)
    expect(verifyCsrfToken(secret, null)).toBe(false)
    expect(verifyCsrfToken(secret, '')).toBe(false)
  })
})

describe('cookies', () => {
  it('serialises the legacy shield-style attributes', () => {
    const cookie = serializeCookie('csrf-secret', 'abc.def', { maxAge: 7200, sameSite: 'Lax' })
    expect(cookie).toBe('csrf-secret=abc.def; Path=/; Max-Age=7200; SameSite=Lax')
  })

  it('parses a Cookie header', () => {
    expect(parseCookies('a=1; csrf-secret=x.y; a=2')).toEqual({ a: '2', 'csrf-secret': 'x.y' })
    expect(parseCookies(null)).toEqual({})
  })
})

describe('same-origin guard', () => {
  const guarded = (path: string, headers: Record<string, string> = {}) =>
    isSameOriginRequest(new Request(`http://localhost:3333${path}`, { headers }))

  it('allows same-origin / address-bar navigation and non-browser clients', () => {
    expect(guarded('/undian/lock')).toBe(true)
    expect(guarded('/undian/lock', { 'sec-fetch-site': 'same-origin' })).toBe(true)
    expect(guarded('/undian/lock', { 'sec-fetch-site': 'none' })).toBe(true)
    expect(guarded('/undian/lock', { origin: 'http://localhost:3333' })).toBe(true)
    expect(guarded('/undian/lock', { referer: 'http://localhost:3333/undian/tanding' })).toBe(true)
  })

  it('rejects cross-site, same-site subdomains and foreign origins', () => {
    expect(guarded('/undian/lock', { 'sec-fetch-site': 'cross-site' })).toBe(false)
    expect(guarded('/undian/lock', { 'sec-fetch-site': 'same-site' })).toBe(false)
    expect(guarded('/undian/lock', { origin: 'https://evil.example' })).toBe(false)
    expect(guarded('/undian/lock', { referer: 'https://evil.example/x' })).toBe(false)
  })
})

describe('static resolution', () => {
  it('maps public URLs and uploads to files', () => {
    expect(resolveStaticFile('/css/app.css')?.filePath).toBe(resolve(config.paths.public, 'css/app.css'))
    expect(resolveStaticFile('/uploads/example.png')?.filePath).toBe(
      resolve(config.paths.uploads, 'example.png'),
    )
    expect(resolveStaticFile('/template-bagan.json')).not.toBeNull()
    expect(resolveStaticFile('/fonts/Inter-Bold.woff2')).not.toBeNull()
    expect(resolveStaticFile('/pertandingan/lib/bootstrap.min.css')).not.toBeNull()
  })

  it('blocks traversal, dotfiles, encoded separators and /favicon.ico', () => {
    for (const pathname of [
      '/../package.json',
      '/%2e%2e/package.json',
      '/css/../../package.json',
      '/.env',
      '/lib/odometer-master/.gitignore',
      '/css%2f..%2fpackage.json',
      '/css/app.css%00.png',
      '/favicon.ico',
    ]) {
      expect({ pathname, resolved: resolveStaticFile(pathname) }).toEqual({ pathname, resolved: null })
    }
    expect(safeRelativePath('/css/app.css')).toBe('css/app.css')
  })

  it('has no extension fallback and no directory serving', () => {
    expect(resolveStaticFile('/css/app')).toBeNull()
    expect(resolveStaticFile('/css')).toBeNull()
    expect(resolveStaticFile('/uploads')).toBeNull()
  })

  it('uses mime@1.4.1 content types with lowercase charsets', () => {
    expect(contentTypeFor('app.css')).toBe('text/css; charset=utf-8')
    expect(contentTypeFor('Inter-Bold.woff2')).toBe('application/font-woff2')
    expect(contentTypeFor('template-bagan.json')).toBe('application/json; charset=utf-8')
    expect(contentTypeFor('icon.png')).toBe('image/png')
    expect(contentTypeFor('font.woff2')).toBe('application/font-woff2')
  })
})
