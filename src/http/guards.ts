/**
 * Same-origin guard for the nine state-changing **GET** routes.
 *
 * Legacy protects only POST/PUT/DELETE with CSRF, yet these GET endpoints mutate
 * state and are reached from plain `<a href>` links / `$.get` calls
 * (docs/audit/01-http-routes.md §13.5). The HTML is frozen, so they cannot be
 * turned into POST forms. Plan D6: keep the URLs and reject cross-site requests
 * using `Sec-Fetch-Site` / `Origin` / `Referer`.
 *
 * Decision table:
 * - `Sec-Fetch-Site` present: allow `same-origin` and `none` (address-bar
 *   navigation), reject `same-site` (a sibling subdomain is not trusted) and
 *   `cross-site`.
 * - `Origin` present: must equal the request origin.
 * - else `Referer` present: its origin must equal the request origin.
 * - none of the three headers (curl, tests, old browsers): allow. CSRF is not
 *   applicable to GETs and the legacy app accepted these requests.
 */

/**
 * Manifest path patterns of the GET routes with side effects
 * (audit 01 §13.5, `legacy/start/routes.js:36-37,50,77,95,102,106-107`).
 */
export const SAME_ORIGIN_GET_ROUTES: readonly string[] = [
  '/undian/lock',
  '/pertandingan/jadwal/reset-gelanggang',
  '/pertandingan/jadwal/reset-pool',
  '/pertandingan/jadwal/reset-penampil',
  '/kategori-seni/delete/:id',
  '/pertandingan/generate-jadwal',
  '/pertandingan/generate-jadwal-seni',
  '/tournament/seed/:id',
  '/tournament/delete-data',
]

const GUARDED = new Set(SAME_ORIGIN_GET_ROUTES)

/** Is this manifest path pattern one of the GET-side-effect routes? */
export function isSameOriginGuardedRoute(routePath: string): boolean {
  return GUARDED.has(routePath)
}

/**
 * Browser-origin check described in the module docblock.
 *
 * `request.url` is authoritative for the expected origin; the `Host` header is
 * deliberately not used as the source of truth (proxies rewrite it, which would
 * make a forged `Origin` look valid).
 */
export function isSameOriginRequest(request: Request): boolean {
  let expectedOrigin: string
  try {
    expectedOrigin = new URL(request.url).origin
  } catch {
    return false
  }

  const site = request.headers.get('sec-fetch-site')?.toLowerCase()
  if (site) {
    if (site !== 'same-origin' && site !== 'none') return false
  }

  const origin = request.headers.get('origin')
  if (origin && origin !== 'null') {
    return origin === expectedOrigin
  }

  const referer = request.headers.get('referer')
  if (referer) {
    try {
      return new URL(referer).origin === expectedOrigin
    } catch {
      return false
    }
  }

  return true
}
