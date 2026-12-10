/**
 * Phase 2 cutover contract: `REACT_PAGES` -> exact legacy paths served by the
 * SPA, plus the `serveWebApp` interception rules that keep every other URL
 * legacy.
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
  reactOwnedPaths,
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
  it('only exposes the tournament area in Phase 2', () => {
    expect(REACT_AREA_KEYS).toEqual(['tournament'])
  })
})

describe('parseReactPages — REACT_PAGES parsing', () => {
  it('treats empty / blank / absent values as "no pages"', () => {
    expect(parseReactPages('')).toEqual([])
    expect(parseReactPages('   ')).toEqual([])
    expect(parseReactPages('\t,\n,')).toEqual([])
    expect(parseReactPages(undefined)).toEqual([])
  })

  it('parses known keys and trims whitespace', () => {
    expect(parseReactPages('tournament')).toEqual(['tournament'])
    expect(parseReactPages('  tournament  ')).toEqual(['tournament'])
    expect(parseReactPages(' tournament , ')).toEqual(['tournament'])
  })

  it('ignores unknown keys and is case-sensitive', () => {
    expect(parseReactPages('kategori')).toEqual([])
    expect(parseReactPages('kategori,tournament')).toEqual(['tournament'])
    expect(parseReactPages('Tournament')).toEqual([])
    expect(parseReactPages('TOURNAMENT')).toEqual([])
  })

  it('collapses duplicates and blank comma entries', () => {
    expect(parseReactPages('tournament,tournament')).toEqual(['tournament'])
    expect(parseReactPages(',,tournament,,tournament,')).toEqual(['tournament'])
  })
})

describe('reactOwnedPaths — area -> exact path set', () => {
  it('expands the tournament area to exactly /tournament', () => {
    expect(reactOwnedPaths(['tournament'])).toEqual(new Set(['/tournament']))
  })

  it('is empty for no areas or only unknown areas', () => {
    expect(reactOwnedPaths([]).size).toBe(0)
    expect(reactOwnedPaths(['kategori']).size).toBe(0)
  })

  it('never owns sub-paths or neighbouring paths', () => {
    const owned = reactOwnedPaths(['tournament'])
    for (const path of ['/tournament/create', '/tournament/edit/5', '/tournament/save', '/tournament/', '/tournaments']) {
      expect(owned.has(path)).toBe(false)
    }
  })

  it('tolerates whitespace around area keys', () => {
    expect(reactOwnedPaths([' tournament ']).has('/tournament')).toBe(true)
  })
})

describe('isReactOwnedPath — exact matching', () => {
  it('owns /tournament and nothing else in the area', () => {
    expect(isReactOwnedPath('/tournament', 'tournament')).toBe(true)

    for (const path of [
      '/tournament/create',
      '/tournament/edit/5',
      '/tournament/save',
      '/tournament/',
      '/tournament/index',
      '/tournament/seed/1',
      '/tournaments',
      '/kategori',
      '/',
    ]) {
      expect(isReactOwnedPath(path, 'tournament')).toBe(false)
    }
  })

  it('returns false for everything when the flag is empty or unset', () => {
    expect(isReactOwnedPath('/tournament', '')).toBe(false)
    expect(isReactOwnedPath('/tournament', '   ')).toBe(false)
    expect(isReactOwnedPath('/tournament', 'kategori')).toBe(false)
  })

  it('tolerates whitespace and mixed known/unknown keys', () => {
    expect(isReactOwnedPath('/tournament', '  tournament  ')).toBe(true)
    expect(isReactOwnedPath('/tournament', 'kategori,tournament')).toBe(true)
  })

  it('reads process.env.REACT_PAGES by default', () => {
    setReactPages(undefined)
    expect(isReactOwnedPath('/tournament')).toBe(false)

    setReactPages('tournament')
    expect(isReactOwnedPath('/tournament')).toBe(true)
    expect(isReactOwnedPath('/tournament/create')).toBe(false)

    setReactPages(' kategori ')
    expect(isReactOwnedPath('/tournament')).toBe(false)
  })
})

describe('serveWebApp — React-owned legacy paths', () => {
  it('serves the SPA shell for GET /tournament when the area is enabled', async () => {
    await expectSpaShell(await serveWebApp(appRequest('/tournament'), { pages: ['tournament'] }))
  })

  it('honours REACT_PAGES when no options are passed (production call site)', async () => {
    setReactPages('tournament')
    await expectSpaShell(await serveWebApp(appRequest('/tournament')))

    setReactPages('kategori')
    expect(await serveWebApp(appRequest('/tournament'))).toBeNull()
  })

  it('accepts an already-expanded exact path in options.pages', async () => {
    await expectSpaShell(await serveWebApp(appRequest('/tournament'), { pages: ['/tournament'] }))
  })

  it('leaves sub-paths and other pages legacy (null)', async () => {
    const options = { pages: ['tournament'] }
    for (const path of [
      '/tournament/create',
      '/tournament/edit/5',
      '/tournament/save',
      '/tournament/',
      '/tournament/seed/1',
      '/kategori',
      '/',
    ]) {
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
