/**
 * Route-name helpers — the public naming contract for redirects.
 *
 * Legacy AdonisJS 4 named every route `Controller.action`. The manifest is
 * generated from `legacy/start/routes.js` and stays the frozen name/path table;
 * this module only resolves names to URL patterns.
 */
import { routePaths, type RouteDef, type RouteMethod } from './routes/manifest'

export { routePaths }
export type { RouteDef, RouteMethod }

export type RouteParams = Record<string, string | number | boolean | null | undefined>

/**
 * Resolve a route name to a URL pattern, substituting `:params`.
 * Mirrors Adonis 4 `route(name, params)`: unknown names return null (the
 * adapter turns that into an empty string, exactly like the legacy helper when
 * a route was missing), absent params keep the `:param` placeholder.
 */
export function routeUrl(name: string, params: RouteParams = {}): string | null {
  const pattern = routePaths.get(name)
  if (!pattern) return null

  return pattern.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (placeholder, key: string) => {
    const value = params[key]
    if (value === undefined || value === null) return placeholder
    return encodeURIComponent(String(value))
  })
}
