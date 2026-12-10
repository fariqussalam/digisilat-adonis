/**
 * React SPA hosting (Phase 1 pilot + Phase 2 page cutover).
 *
 * The Vite app lives in `web/`, builds to `web/dist/` with `base: '/app/'`, and
 * is served by the same Bun process. The `/app/*` prefix always belongs to the
 * SPA (Phase 1). Phase 2 additionally lets the SPA take over *exact legacy
 * paths* listed in `REACT_PAGES` (`src/http/react-manifest.ts`), one area at a
 * time; every other legacy URL is untouched, so the frozen route table keeps
 * owning `/tournament/create`, `/tournament/save`, etc.
 *
 * Behaviour:
 * - `GET /app` and `GET /app/<anything>` -> `dist/index.html` (client-side
 *   routing; TanStack Router owns the sub-paths),
 * - `GET /app/assets/...` (and any real file under `dist/`) -> the file with
 *   its mime type; hashed assets are immutable, `index.html` is no-cache,
 * - `GET <react-owned exact path>` (e.g. `/tournament` when
 *   `REACT_PAGES=tournament`) -> `dist/index.html`; those paths never map to a
 *   file, they are always the SPA shell,
 * - traversal/dotfiles/absolute paths are rejected (falls through to the legacy
 *   404),
 * - a missing build answers `503` with a build hint instead of a 404, so a
 *   forgotten `bun run web:build` is obvious.
 *
 * The API lives at `/api/v2/*` and is handled by `src/api/`; this module never
 * touches it.
 */
import { existsSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { config } from './config'
import { isReactOwnedPath, reactOwnedPaths } from './http/react-manifest'
import { contentTypeFor } from './static/index'

/** `web/dist` next to the app sources (works from any cwd). */
export const WEB_DIST = join(config.paths.root, 'web', 'dist')

const INDEX_HTML = join(WEB_DIST, 'index.html')
const APP_PREFIX = '/app'

const HTML_HEADERS = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } as const
const IMMUTABLE_HEADERS = { 'cache-control': 'public, max-age=31536000, immutable' } as const
const NO_CACHE_HEADERS = { 'cache-control': 'no-cache' } as const

function notBuiltResponse(): Response {
  return new Response(
    [
      '503 - React app not built',
      '',
      'Run `bun run web:build` (or `cd web && bun run build`) and restart the server.',
      '',
    ].join('\n'),
    { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } },
  )
}

/** Decoded pathname, or null when it is malformed / not ours. */
function requestPathname(request: Request): string | null {
  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    return null
  }
  try {
    return decodeURIComponent(url.pathname)
  } catch {
    return null
  }
}

export interface ServeWebAppOptions {
  /**
   * React area keys whose exact paths this handler owns. Omitted -> read
   * `process.env.REACT_PAGES` (the production call site); an explicit empty
   * array disables the Phase 2 cutover regardless of the environment.
   */
  readonly pages?: readonly string[]
}

/** Does this path belong to an enabled React area? */
function ownsLegacyPath(pathname: string, pages: readonly string[] | undefined): boolean {
  if (pages === undefined) return isReactOwnedPath(pathname)
  // `pages` is the parsed area-key list (`parseReactPages` output); an
  // already-expanded exact path is accepted too, so callers that precomputed
  // `reactOwnedPaths` can pass their set through without re-parsing.
  if (reactOwnedPaths(pages).has(pathname)) return true
  return pages.some((page) => page.trim() === pathname)
}

/**
 * Is this request for the React app? Returns `null` for everything else so the
 * caller can continue with the legacy pipeline.
 */
export async function serveWebApp(
  request: Request,
  options: ServeWebAppOptions = {},
): Promise<Response | null> {
  if (request.method !== 'GET') return null

  const pathname = requestPathname(request)
  if (pathname === null) return null

  const isAppPath = pathname === APP_PREFIX || pathname.startsWith(`${APP_PREFIX}/`)
  if (!isAppPath && !ownsLegacyPath(pathname, options.pages)) return null

  // `/app/*` can resolve to a real built file; a React-owned legacy path never
  // does (it is a page URL, not an asset URL) and always gets the SPA shell.
  const relative = isAppPath
    ? pathname === APP_PREFIX
      ? ''
      : pathname.slice(APP_PREFIX.length + 1)
    : null

  // A real file under dist/ wins (assets/...), then the SPA shell.
  if (relative !== null && relative !== '' && relative !== 'index.html' && !relative.split('/').includes('..')) {
    const candidate = resolve(WEB_DIST, relative)
    if (candidate.startsWith(WEB_DIST + sep) && existsSync(candidate) && statSync(candidate).isFile()) {
      const immutable = relative.startsWith('assets/')
      return new Response(await Bun.file(candidate).arrayBuffer(), {
        headers: { 'content-type': contentTypeFor(candidate), ...(immutable ? IMMUTABLE_HEADERS : NO_CACHE_HEADERS) },
      })
    }
  }

  if (!existsSync(INDEX_HTML)) return notBuiltResponse()

  return new Response(await Bun.file(INDEX_HTML).arrayBuffer(), { headers: HTML_HEADERS })
}
