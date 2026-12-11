/**
 * React ownership contract: `REACT_PAGES` -> page patterns served by the SPA,
 * plus the `serveWebApp` interception rules that keep server-only GETs
 * (downloads/prints) on the server side.
 *
 * The production default is every page pattern (the flag unset); an explicit
 * empty string is the tests/dev kill switch.
 *
 * The manifest is pure, so most tests call it directly. The `serveWebApp`
 * tests use the real `web/dist` build (the production handler) and degrade to
 * the documented 503 when the build is absent, so they stay green in a fresh
 * checkout and while `web/` is rebuilt by another agent.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  REACT_AREA_KEYS,
  isReactOwnedPath,
  parseReactPages,
  patternMatches,
  reactOwnedPatterns,
} from '../../src/http/react-manifest'
import { serveWebApp, WEB_DIST } from '../../src/web-serve'

const ORIGINAL_REACT_PAGES = process.env.REACT_PAGES

afterEach(() => {
  if (ORIGINAL_REACT_PAGES === undefined) delete process.env.REACT_PAGES
  else process.env.REACT_PAGES = ORIGINAL_REACT_PAGES
})

function setReactPages(raw: string | undefined): void {
  if (raw === undefined) delete process.env.REACT_PAGES
  else process.env.REACT_PAGES = raw
}

function appRequest(path: string, method = 'GET'): Request {
  return new Request(`http://localhost${path}`, { method })
}

const INDEX_HTML = join(WEB_DIST, 'index.html')

/** The build may legitimately be missing (fresh checkout / concurrent rebuild). */
function buildExists(): boolean {
  return existsSync(INDEX_HTML)
}

/** First hashed JS asset from the real build, or null when there is none. */
function firstBuiltJsAsset(): string | null {
  const assetsDir = join(WEB_DIST, 'assets')
  if (!existsSync(assetsDir)) return null
  return readdirSync(assetsDir).find((name) => name.endsWith('.js')) ?? null
}

/** `/app` shell assertions shared by the `/app` and cutover-path tests. */
async function expectSpaShell(response: Response | null): Promise<void> {
  expect(response).not.toBeNull()
  if (!buildExists()) {
    expect(response!.status).toBe(503)
    expect(await response!.text()).toContain('React app not built')
    return
  }
  expect(response!.status).toBe(200)
  expect(response!.headers.get('content-type')).toBe('text/html; charset=utf-8')
  expect(response!.headers.get('cache-control')).toBe('no-cache')
  const served = new Uint8Array(await response!.arrayBuffer())
  const built = new Uint8Array(await Bun.file(INDEX_HTML).arrayBuffer())
  expect(served).toEqual(built)
}

describe('react-manifest — area table', () => {
  it('exposes every cutover area in a stable order', () => {
    expect(REACT_AREA_KEYS).toEqual([
      'home',
      'tournament',
      'kategori',
      'peserta',
      'undian',
      'jadwal',
      'rekap',
      'live',
    ])
  })
})

describe('parseReactPages — REACT_PAGES parsing', () => {
  it('defaults an unset flag to all pages but treats empty/blank as none', () => {
    expect(parseReactPages(undefined)).toEqual(['all'])
    expect(parseReactPages('')).toEqual([])
    expect(parseReactPages('   ')).toEqual([])
    expect(parseReactPages('\t,\n,')).toEqual([])
  })

  it('parses known keys and trims whitespace', () => {
    expect(parseReactPages('tournament')).toEqual(['tournament'])
    expect(parseReactPages('  tournament  ')).toEqual(['tournament'])
    expect(parseReactPages(' tournament , ')).toEqual(['tournament'])
  })

  it('ignores unknown keys and is case-sensitive', () => {
    expect(parseReactPages('nope')).toEqual([])
    expect(parseReactPages('nope,tournament')).toEqual(['tournament'])
    expect(parseReactPages('Tournament')).toEqual([])
    expect(parseReactPages('TOURNAMENT')).toEqual([])
  })

  it('collapses duplicates and accepts the all key', () => {
    expect(parseReactPages('tournament,tournament')).toEqual(['tournament'])
    expect(parseReactPages('all')).toEqual(['all'])
    expect(parseReactPages(',,tournament,,tournament,')).toEqual(['tournament'])
  })
})

describe('pattern matching', () => {
  it('handles exact, param and wildcard patterns', () => {
    expect(patternMatches('/tournament', '/tournament')).toBe(true)
    expect(patternMatches('/tournament/', '/tournament')).toBe(true)
    expect(patternMatches('/tournament/create', '/tournament')).toBe(false)
    expect(patternMatches('/tournament/edit/5', '/tournament/edit/:id')).toBe(true)
    expect(patternMatches('/tournament/edit/5/extra', '/tournament/edit/:id')).toBe(false)
    expect(patternMatches('/file/download', '/file/*')).toBe(true)
    expect(patternMatches('/file', '/file/*')).toBe(false)
  })
})

describe('reactOwnedPatterns — area -> pattern expansion', () => {
  it('expands tournament to its three page URLs', () => {
    expect(reactOwnedPatterns(['tournament'])).toEqual([
      '/tournament',
      '/tournament/create',
      '/tournament/edit/:id',
    ])
  })

  it('is empty for no areas or only unknown areas', () => {
    expect(reactOwnedPatterns([])).toHaveLength(0)
    expect(reactOwnedPatterns(['nope'])).toHaveLength(0)
  })

  it('expands all to every area pattern exactly once', () => {
    const all = reactOwnedPatterns(['all'])
    expect(all).toContain('/tournament')
    expect(all).toContain('/tanding/gelanggang/:nomor/:halaman')
    expect(all).toContain('/seni/jadwal')
    expect(new Set(all).size).toBe(all.length)
  })

  it('accepts explicit /patterns for tests and ops', () => {
    expect(reactOwnedPatterns(['/some/path'])).toEqual(['/some/path'])
  })
})

describe('isReactOwnedPath — pattern matching', () => {
  it('owns the whole tournament area but not its mutations', () => {
    for (const path of ['/tournament', '/tournament/create', '/tournament/edit/5']) {
      expect(isReactOwnedPath(path, 'tournament')).toBe(true)
    }
    expect(isReactOwnedPath('/tournament/', 'tournament')).toBe(true)
    for (const path of ['/tournament/save', '/tournaments', '/kategori', '/']) {
      expect(isReactOwnedPath(path, 'tournament')).toBe(false)
    }
  })

  it('all owns pages but never server-only GETs', () => {
    expect(isReactOwnedPath('/kategori', 'all')).toBe(true)
    expect(isReactOwnedPath('/peserta/create/tanding', 'all')).toBe(true)
    expect(isReactOwnedPath('/tanding/gelanggang/1/juri', 'all')).toBe(true)
    expect(isReactOwnedPath('/seni/pool/3/timer', 'all')).toBe(true)

    for (const path of [
      '/file/download',
      '/pertandingan/cetak-jadwal/all',
      '/pertandingan/cetak-jadwal-tanding/all',
      '/pertandingan/export-pdf',
      '/pertandingan/get-nilai',
      '/pertandingan/bracket-info',
      '/tanding/pengumuman-pemenang',
      '/api/v2/csrf',
      '/socket.io/',
      '/css/app.css',
    ]) {
      expect(isReactOwnedPath(path, 'all')).toBe(false)
    }
  })

  it('returns false for everything when the flag is explicitly empty', () => {
    expect(isReactOwnedPath('/tournament', '')).toBe(false)
    expect(isReactOwnedPath('/tournament', '   ')).toBe(false)
    expect(isReactOwnedPath('/tournament', 'nope')).toBe(false)
  })

  it('reads process.env.REACT_PAGES by default and owns pages when it is unset', () => {
    setReactPages(undefined)
    expect(isReactOwnedPath('/tournament')).toBe(true)
    expect(isReactOwnedPath('/file/download')).toBe(false)

    setReactPages('')
    expect(isReactOwnedPath('/tournament')).toBe(false)

    setReactPages('tournament')
    expect(isReactOwnedPath('/tournament/create')).toBe(true)

    setReactPages('live')
    expect(isReactOwnedPath('/tanding/gelanggang/1/juri')).toBe(true)
    expect(isReactOwnedPath('/tournament')).toBe(false)
  })
})

describe('serveWebApp — React-owned legacy paths', () => {
  it('serves the SPA shell for tournament pages when the area is enabled', async () => {
    for (const path of ['/tournament', '/tournament/create', '/tournament/edit/5']) {
      await expectSpaShell(await serveWebApp(appRequest(path), { pages: ['tournament'] }))
    }
  })

  it('serves every page path by default when no options are passed (production)', async () => {
    setReactPages(undefined)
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
      await expectSpaShell(await serveWebApp(appRequest(path)))
    }
    expect(await serveWebApp(appRequest('/file/download'))).toBeNull()
    expect(await serveWebApp(appRequest('/api/v2/csrf'))).toBeNull()
  })

  it('honours REACT_PAGES when no options are passed (production call site)', async () => {
    setReactPages('tournament')
    await expectSpaShell(await serveWebApp(appRequest('/tournament')))

    setReactPages('kategori')
    expect(await serveWebApp(appRequest('/tournament'))).toBeNull()
  })

  it('accepts an already-expanded pattern in options.pages', async () => {
    await expectSpaShell(await serveWebApp(appRequest('/tournament/edit/7'), { pages: ['/tournament/edit/:id'] }))
  })

  it('leaves server-only GETs and other pages legacy (null)', async () => {
    const options = { pages: ['all'] }
    for (const path of ['/file/download', '/pertandingan/export-pdf', '/api/v2/csrf', '/css/app.css']) {
      expect(await serveWebApp(appRequest(path), options)).toBeNull()
    }
  })

  it('never intercepts non-GET requests', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']) {
      expect(await serveWebApp(appRequest('/tournament', method), { pages: ['tournament'] })).toBeNull()
    }
  })

  it('lets an explicit pages list override the environment (kill switch)', async () => {
    setReactPages('tournament')
    expect(await serveWebApp(appRequest('/tournament'), { pages: [] })).toBeNull()
    expect(await serveWebApp(appRequest('/tournament'), { pages: ['kategori'] })).toBeNull()
  })

  it('still serves /app and /app/* exactly as before', async () => {
    for (const path of ['/app', '/app/', '/app/tournament', '/app/create']) {
      await expectSpaShell(await serveWebApp(appRequest(path), { pages: [] }))
    }
  })

  it('still serves real /app/assets/*.js files from the build', async () => {
    const asset = firstBuiltJsAsset()
    if (!asset) return // no build right now; the 503 path is covered above

    const response = await serveWebApp(appRequest(`/app/assets/${asset}`), { pages: [] })
    expect(response).not.toBeNull()
    expect(response!.status).toBe(200)
    expect(response!.headers.get('content-type')).toMatch(/^application\/javascript/)
    expect(response!.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(new Uint8Array(await response!.arrayBuffer())).toEqual(
      new Uint8Array(await Bun.file(join(WEB_DIST, 'assets', asset)).arrayBuffer()),
    )
  })

  it('returns null outside the SPA paths and for non-GET /app requests', async () => {
    expect(await serveWebApp(appRequest('/'), { pages: ['tournament'] })).toBeNull()
    expect(await serveWebApp(appRequest('/api/v2/csrf'), { pages: ['tournament'] })).toBeNull()
    expect(await serveWebApp(appRequest('/app', 'POST'), { pages: ['tournament'] })).toBeNull()
  })
})
