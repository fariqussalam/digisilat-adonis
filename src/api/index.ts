/**
 * `/api/v2` seam — the additive JSON API the React SPA talks to.
 *
 * This module owns routing, the success/error envelope and the try/catch that
 * turns every failure into JSON. Route modules (`src/api/screens/*`) are pure
 * `deps → data` functions; they never touch `Request`/`Response`. A handler
 * that genuinely needs the request (cookies, headers — e.g. the CSRF
 * bootstrap) receives it via `deps.request` and may return a `Response`
 * itself; such responses are passed through without re-wrapping.
 *
 * Contract with the legacy pipeline (`src/app.ts`):
 *
 *   - non-`/api/` paths return `null`, so the caller falls through to the
 *     frozen Elysia/Edge pipeline untouched;
 *   - every `/api/*` path returns a JSON `Response`, including 404/405/500;
 *   - nothing here throws: a DB failure becomes `500 { code: "INTERNAL" }`
 *     without a stack trace and without logging request data;
 *   - auth is deferred (Phase 1 is unauthenticated by decision, see
 *     docs/EVOLUTION_PLAN.md §10).
 *
 * Method handling: a known path with an unsupported method answers 405 + an
 * `Allow` header; an unknown `/api/*` path answers 404.
 */
import { apiErrorResponse, apiSuccessResponse } from '../../shared/http'
import type { Db } from '../db/client'
import { CSRF_PATH } from './csrf'
import { ApiError, apiErrorFromUnknown, toApiErrorBody } from './errors'
import { ROUTES } from './routes/index'

export { ROUTES }

export { CSRF_PATH } from './csrf'

/** Methods the seam can route. Anything else on a known path is a 405. */
export type ApiMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS'

/** Only the shape the seam guarantees; the caller decides how `database` is wired. */
export interface ApiDeps {
  /** Defaults to the process-wide `appDb()` inside the domain function. */
  readonly database?: Db
  /** The request being handled (available to handlers that need headers/cookies). */
  readonly request?: Request
  /** Decoded `:param` segments from a parameterised route (e.g. `$nomor`). */
  readonly params?: Readonly<Record<string, string>>
}

export type ApiHandler = (deps: ApiDeps) => unknown | Promise<unknown>

export interface ApiRoute {
  readonly path: string
  readonly methods: Partial<Record<ApiMethod, ApiHandler>>
}

const API_PREFIX = '/api/'

/** Method order used for the `Allow` header on 405 responses. */
const METHOD_ORDER: readonly ApiMethod[] = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']


/**
 * Pathname of the request, or `null` when the URL cannot be parsed (which is
 * never an `/api/` request and must fall through rather than crash).
 */
function requestPathname(url: string): string | null {
  try {
    return new URL(url, 'http://localhost').pathname
  } catch {
    return null
  }
}

/** `/api/v2/foo/` and `/api/v2/foo` are the same route; the root `/` is kept. */
function normalizePath(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname
}

export interface ApiRouteMatch {
  readonly route: ApiRoute
  readonly params: Readonly<Record<string, string>>
}

/**
 * Match one pathname against a route table.
 *
 * Static segments match literally; `:name` captures one segment (decoded);
 * a trailing `*` would match the rest but is not used today. The first match in
 * table order wins, so route modules must list static paths before dynamic
 * ones (the per-area tables already do).
 */
export function matchApiPath(
  pathname: string,
  table: readonly ApiRoute[] = ROUTES,
): ApiRouteMatch | null {
  const have = pathname.split('/').filter(Boolean)

  for (const route of table) {
    const want = route.path.split('/').filter(Boolean)
    if (want.length !== have.length) continue

    const params: Record<string, string> = {}
    let matched = true
    for (let i = 0; i < want.length; i += 1) {
      const segment = want[i]!
      const value = have[i]!
      if (segment.startsWith(':')) {
        try {
          params[segment.slice(1)] = decodeURIComponent(value)
        } catch {
          matched = false
          break
        }
        continue
      }
      if (segment !== value) {
        matched = false
        break
      }
    }

    if (matched) return { route, params }
  }

  return null
}

function findRoute(pathname: string): ApiRouteMatch | null {
  return matchApiPath(pathname)
}

function allowedMethods(route: ApiRoute): ApiMethod[] {
  return METHOD_ORDER.filter((method) => route.methods[method] !== undefined)
}

/**
 * Handle one request when it belongs to the JSON API.
 *
 * @returns a JSON `Response` for `/api/*`; `null` otherwise so the legacy
 *          pipeline keeps serving the request.
 */
export async function handleApi(request: Request, deps: ApiDeps = {}): Promise<Response | null> {
  const pathname = requestPathname(request.url)
  if (pathname === null || !pathname.startsWith(API_PREFIX)) return null

  const routePath = normalizePath(pathname)
  try {
    const match = findRoute(routePath)
    if (!match) {
      throw new ApiError('NOT_FOUND', `API route not found: ${routePath}`)
    }
    const route = match.route

    const method = request.method.toUpperCase() as ApiMethod
    const handler = route.methods[method]
    if (!handler) {
      const error = new ApiError(
        'METHOD_NOT_ALLOWED',
        `Method ${method} is not allowed for ${routePath}`,
      )
      return apiErrorResponse(toApiErrorBody(error), error.status, {
        allow: allowedMethods(route).join(', '),
      })
    }

    const result = await handler({ ...deps, request, params: match.params })
    // A handler that writes its own headers (e.g. `set-cookie` for the CSRF
    // bootstrap) returns the final Response; everything else is a data payload
    // and gets the standard `{ data }` envelope.
    if (result instanceof Response) return result
    return apiSuccessResponse(result)
  } catch (error) {
    const apiError = apiErrorFromUnknown(error)
    return apiErrorResponse(toApiErrorBody(apiError), apiError.status)
  }
}
