/**
 * React SPA hosting (Phase 1 pilot).
 *
 * The Vite app lives in `web/`, builds to `web/dist/` with `base: '/app/'`, and
 * is served by the same Bun process under `/app/*`. Legacy URLs are untouched:
 * this handler only answers the `/app` prefix, so the frozen route table keeps
 * owning every existing path.
 *
 * Behaviour:
 * - `GET /app` and `GET /app/<anything>` -> `dist/index.html` (client-side
 *   routing; TanStack Router owns the sub-paths),
 * - `GET /app/assets/...` (and any real file under `dist/`) -> the file with
 *   its mime type; hashed assets are immutable, `index.html` is no-cache,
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

/**
 * Is this request for the React app? Returns `null` for everything else so the
 * caller can continue with the legacy pipeline.
 */
export async function serveWebApp(request: Request): Promise<Response | null> {
  if (request.method !== 'GET') return null

  const pathname = requestPathname(request)
  if (pathname === null) return null
  if (pathname !== APP_PREFIX && !pathname.startsWith(`${APP_PREFIX}/`)) return null

  const relative = pathname === APP_PREFIX ? '' : pathname.slice(APP_PREFIX.length + 1)

  // A real file under dist/ wins (assets/...), then the SPA shell.
  if (relative !== '' && relative !== 'index.html' && !relative.split('/').includes('..')) {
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
