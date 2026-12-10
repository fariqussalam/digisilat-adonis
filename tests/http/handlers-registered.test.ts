/**
 * Handler-registration guarantee (Phase 1, H10).
 *
 * `src/app.ts` answers `501 Not Implemented` for a manifest route whose handler
 * module never registered (and logs a warning). That is a safe fallback, but it
 * means a typo or a forgotten `registerHandler` call silently breaks a page in
 * production. These tests load the real handler modules through
 * `loadHandlers()` and fail loudly instead.
 *
 * The manifest itself is frozen (73 routes, 68 distinct controller actions), so
 * the checks below are: every non-`view:` route has a registered handler, and
 * the manifest maps each handler to a real route (no empty handler names).
 */
import { beforeAll, describe, expect, it } from 'bun:test'
import { loadHandlers } from '../../src/app'
import { hasHandler } from '../../src/http/registry'
import { routePaths, routes } from '../../src/routes/manifest'

/** `view:index` is `Route.on('/').render(...)`, not a registered action. */
function isControllerHandler(handler: string): boolean {
  return !handler.startsWith('view:')
}

beforeAll(async () => {
  // Idempotent: the app module memoises handler discovery.
  await loadHandlers()
})

describe('manifest → registered handlers', () => {
  it('gives every manifest route a non-empty handler name', () => {
    const blankHandlers = routes
      .filter((route) => route.handler.trim() === '')
      .map((route) => `${route.method} ${route.path}`)

    expect(blankHandlers, `routes with an empty handler: ${blankHandlers.join(', ')}`).toEqual([])
  })

  it('registers every controller action named by the manifest', () => {
    const missing = [...new Set(routes.map((route) => route.handler))]
      .filter(isControllerHandler)
      .filter((handler) => !hasHandler(handler))

    expect(
      missing,
      `manifest handlers with no registered implementation: ${missing.join(', ')}`,
    ).toEqual([])
  })

  it('maps every controller handler to one of its own manifest routes', () => {
    const inconsistent: string[] = []

    for (const handler of new Set(routes.map((route) => route.handler))) {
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
