/**
 * Unit coverage for the middleware primitives (no server): form normalisation,
 * CSRF signing, same-origin rules and static path resolution.
 */
import { describe, expect, it } from 'bun:test'
import { resolve } from 'node:path'
import {
  convertEmptyStringsToNull,
  formValuesFrom,
  parseRequestBody,
  selectFile,
  toUploadedFile,
} from '../../src/http/body'
import {
  createCsrfSecret,
  readCsrfState,
  signCsrfSecret,
  verifyCsrfCookie,
  verifyCsrfToken,
} from '../../src/http/csrf'
import { parseCookies, serializeCookie } from '../../src/http/cookies'
import { isSameOriginGuardedRoute, isSameOriginRequest, SAME_ORIGIN_GET_ROUTES } from '../../src/http/guards'
import { contentTypeFor, resolveStaticFile, safeRelativePath } from '../../src/static/index'
import { config } from '../../src/config'

describe('body parser limits', () => {
  it('rejects bodies over the legacy 20 MB limit with a 413', async () => {
    const request = new Request('http://localhost/upload', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': String(21 * 1024 * 1024),
      },
      body: 'a=1',
    })
    await expect(parseRequestBody(request, 'application/x-www-form-urlencoded')).rejects.toMatchObject({
      status: 413,
    })
  })

  it('rejects malformed JSON with a 400', async () => {
    const request = new Request('http://localhost/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not json',
    })
    await expect(parseRequestBody(request, 'application/json')).rejects.toMatchObject({ status: 400 })
  })
})

describe('form body normalisation', () => {
  it('collapses repeated and foo[] keys into arrays (qs/Adonis parity)', () => {
    const { values } = formValuesFrom(
      new URLSearchParams('nama[]=a&nama[]=b&kelas[]=1&plain=x&plain=y'),
    )
    expect(values).toEqual({ nama: ['a', 'b'], kelas: ['1'], plain: ['x', 'y'] })
  })

  it('turns top-level empty strings into null but leaves arrays untouched', () => {
    const { values } = formValuesFrom(new URLSearchParams('a=&b=x&arr[]=1&arr[]='))
    const normalised = convertEmptyStringsToNull(values)
    expect(normalised.a).toBeNull()
    expect(normalised.b).toBe('x')
    expect(normalised.arr).toEqual(['1', ''])
  })

  it('validates uploads with the legacy 10 MB / image-only rules', async () => {
    const png = new File([new Uint8Array(8)], 'logo.png', { type: 'image/png' })
    const text = new File(['hello'], 'notes.txt', { type: 'text/plain' })
    const files = {
      logo_1: [toUploadedFile('logo_1', png)],
      doc: [toUploadedFile('doc', text)],
    }

    expect(selectFile(files, 'logo_1', { types: ['image'], size: config.limits.fileMaxBytes })?.clientName).toBe('logo.png')
    expect(selectFile(files, 'doc', { types: ['image'] })).toBeNull()
    expect(selectFile(files, 'missing', { types: ['image'] })).toBeNull()

    const huge = new File([new Uint8Array(32)], 'big.png', { type: 'image/png' })
    const hugeFiles = { logo_1: [toUploadedFile('logo_1', huge)] }
    expect(selectFile(hugeFiles, 'logo_1', { types: ['image'], size: 16 })).toBeNull()
  })
})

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

  it('lists exactly the nine GET-side-effect routes from audit 01 §13.5', () => {
    expect(SAME_ORIGIN_GET_ROUTES.length).toBe(9)
    expect(isSameOriginGuardedRoute('/undian/lock')).toBe(true)
    expect(isSameOriginGuardedRoute('/kategori-seni/delete/:id')).toBe(true)
    expect(isSameOriginGuardedRoute('/kategori')).toBe(false)
  })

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
    expect(resolveStaticFile('/uploads/logo_1_Pra_Porda_2021.png')?.filePath).toBe(
      resolve(config.paths.uploads, 'logo_1_Pra_Porda_2021.png'),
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
