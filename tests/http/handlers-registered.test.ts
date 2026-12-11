/**
 * Handler-registration guarantee (Phase 1, H10; updated for the React cutover).
 *
 * `src/app.ts` mounts only the server-side slice of the frozen manifest: every
 * POST action plus the server-only GETs (downloads, prints, JSON actions and
 * state-changing GETs). Page GETs belong to the React SPA and are deliberately
 * not mounted. A mounted route without a registered handler would answer
 * `501 Not Implemented` in production, so these tests load the real handler
 * modules through `loadHandlers()` and fail loudly instead.
 *
 * The manifest itself stays frozen (73 routes) and keeps serving
 * `ctx.route('Controller.action')` redirects.
 */
import { beforeAll, describe, expect, it } from 'bun:test'
import { isMountedRoute, loadHandlers } from '../../src/app'
import { hasHandler } from '../../src/http/registry'
import { isReactOwnedPath } from '../../src/http/react-manifest'
import { routePaths, routes } from '../../src/routes/manifest'

/** `view:index` is `Route.on('/').render(...)`, not a registered action. */
function isControllerHandler(handler: string): boolean {
  return !handler.startsWith('view:')
}

/** Fill `:param` segments with a representative value. */
function samplePath(path: string): string {
  return path.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, '1')
}

const mountedRoutes = routes.filter(isMountedRoute)
const reactPageRoutes = routes.filter(
  (route) => route.method === 'GET' && isReactOwnedPath(samplePath(route.path), 'all'),
)

beforeAll(async () => {
  // Idempotent: the app module memoises handler discovery.
  await loadHandlers()
})

describe('manifest → registered handlers', () => {
  it('gives every mounted route a non-empty handler name', () => {
    const blankHandlers = mountedRoutes
      .filter((route) => route.handler.trim() === '')
      .map((route) => `${route.method} ${route.path}`)

    expect(blankHandlers, `routes with an empty handler: ${blankHandlers.join(', ')}`).toEqual([])
  })

  it('registers every controller action named by a mounted route', () => {
    const missing = [...new Set(mountedRoutes.map((route) => route.handler))]
      .filter(isControllerHandler)
      .filter((handler) => !hasHandler(handler))

    expect(
      missing,
      `mounted handlers with no registered implementation: ${missing.join(', ')}`,
    ).toEqual([])
  })

  it('maps every controller handler to one of its own manifest routes', () => {
    const inconsistent: string[] = []

    for (const handler of new Set(mountedRoutes.map((route) => route.handler))) {
      if (!isControllerHandler(handler)) continue

      const mappedPath = routePaths.get(handler)
      if (mappedPath === undefined) {
        inconsistent.push(`${handler}: missing from routePaths`)
        continue
      }
      if (!routes.some((route) => route.handler === handler && route.path === mappedPath)) {
        inconsistent.push(`${handler}: routePaths maps to ${mappedPath}, not a route of that handler`)
      }
    }

    expect(inconsistent).toEqual([])
  })
})

describe('React page GETs are not mounted', () => {
  it('skips every React-owned page GET', () => {
    expect(reactPageRoutes.length).toBeGreaterThanOrEqual(25)
    for (const route of reactPageRoutes) {
      expect({ path: route.path, mounted: isMountedRoute(route) }).toEqual({
        path: route.path,
        mounted: false,
      })
    }
  })

  it('keeps every POST route mounted', () => {
    for (const route of routes.filter((r) => r.method === 'POST')) {
      expect({ path: route.path, mounted: isMountedRoute(route) }).toEqual({
        path: route.path,
        mounted: true,
      })
    }
  })

  it('keeps the server-only GETs mounted (downloads, prints, JSON, actions)', () => {
    const serverOnly = [
      '/file/download',
      '/pertandingan/cetak-jadwal/all-pool',
      '/pertandingan/cetak-jadwal-tanding/all',
      '/pertandingan/get-nilai',
      '/pertandingan/bracket-info',
      '/pertandingan/generate-jadwal',
      '/pertandingan/generate-jadwal-seni',
      '/pertandingan/jadwal/reset-gelanggang',
      '/pertandingan/jadwal/reset-pool',
      '/pertandingan/jadwal/reset-penampil',
      '/tournament/seed/:id',
      '/tournament/delete-data',
      '/kategori-seni/delete/:id',
      '/kategori-seni/manual-update',
      '/undian/lock',
    ] as const

    for (const path of serverOnly) {
      const route = routes.find((r) => r.method === 'GET' && r.path === path)
      expect({ path, found: route !== undefined }).toEqual({ path, found: true })
      expect({ path, mounted: isMountedRoute(route!) }).toEqual({ path, mounted: true })
      expect({ path, handler: hasHandler(route!.handler) }).toEqual({ path, handler: true })
    }
  })

  it('keeps the manifest frozen at 73 routes', () => {
    expect(routes.length).toBe(73)
  })
})
