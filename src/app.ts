/**
 * Elysia application: static-first request pipeline, the frozen legacy route
 * table from `src/routes/manifest.ts`, and the handler registry seam.
 *
 * Only server-side routes are mounted: every POST action plus the server-only
 * GETs (downloads, prints, JSON actions, state-changing GETs). Page GETs belong
 * to the React SPA (`src/web-serve.ts`), so mounting them would only keep a dead
 * Edge-rendering dispatch path around. `src/routes/manifest.ts` stays the full
 * frozen name/path table used by `ctx.route('Controller.action')`.
 *
 * Pipeline (mirrors the Adonis chain in docs/audit/01-http-routes.md §2):
 *
 *   Static (server middleware, public/)            -> onRequest
 *   BodyParser (form/multipart/JSON, 20 MB)       -> onParse
 *   Session (CSRF secret cookie)                  -> dispatch()
 *   Shield (CSRF POST / same-origin guarded GETs) -> dispatch()
 *   ConvertEmptyStringsToNull                     -> body.ts
 *   TournamentHelper (active tournament)          -> dispatch() -> ctx.activeTournament
 *   Route action                                  -> handler registry
 *
 * Handlers are auto-discovered from `src/http/handlers/**` so later phases only
 * add files (their write scopes exclude this module). A route whose handler has
 * not landed answers `501 Not Implemented: Controller.action` and logs the name.
 */
import { existsSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Elysia } from 'elysia'
import { routes, type RouteDef } from './routes/manifest'
import { isReactOwnedPath } from './http/react-manifest'
import { handleStatic } from './static/index'
import { isParsedBody, parseRequestBody, type ParsedBody } from './http/body'
import {
  createContext,
  resolveHandlerResult,
  type Handler,
  type HandlerContext,
  type HandlerResult,
} from './http/context'
import { extractCsrfToken, readCsrfState, verifyCsrfToken } from './http/csrf'
import { parseCookies } from './http/cookies'
import { isHttpError } from './http/errors'
import { basicAuthAllows, basicAuthChallenge } from './http/basic-auth'
import { config } from './config'
import { handleApi } from './api'
import { serveWebApp } from './web-serve'
import { isSameOriginGuardedRoute, isSameOriginRequest } from './http/guards'
import {
  getHandler,
  hasHandler,
  listHandlers,
  registerHandler,
  clearHandlers,
} from './http/registry'
import {
  errorResponse,
  finalizeResponse,
  forbiddenResponse,
  internalServerErrorResponse,
  notFoundResponse,
  notImplementedResponse,
} from './http/response'
import { getActiveTournament } from './http/tournament'

export type { Handler, HandlerContext, HandlerResult }
export { registerHandler, getHandler, hasHandler, listHandlers, clearHandlers }

/** Fill `:param` segments with a representative value for ownership checks. */
function samplePath(path: string): string {
  return path.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, '1')
}

/**
 * Is this manifest route mounted on the server?
 *
 * False for a GET whose sample path is owned by the React SPA (page URLs); all
 * POST routes and the server-only GETs (downloads/prints/JSON/state-changing
 * actions) are mounted.
 */
export function isMountedRoute(route: RouteDef): boolean {
  if (route.method !== 'GET') return true
  return !isReactOwnedPath(samplePath(route.path), 'all')
}

const EMPTY_PARSED: ParsedBody = {
  __digisilatParsed: true,
  body: {},
  rawBody: {},
  files: {},
}

/**
 * Adonis Shield parity:
 * - POST/PUT/DELETE require a CSRF token; legacy registered no PUT/DELETE
 *   routes, so every mutating manifest route is POST here,
 * - the nine state-changing GETs are protected by the same-origin guard.
 */
async function dispatch(
  route: RouteDef,
  request: Request,
  params: Record<string, string | undefined>,
  elysiaBody: unknown,
): Promise<Response> {
  const method = request.method.toUpperCase()

  // The legacy table registers GET/POST only; Adonis answered 404 for HEAD on
  // these paths (static HEAD is handled earlier by `handleStatic`). Elysia
  // auto-routes HEAD to GET handlers, which would execute side-effect GETs, so
  // reject it explicitly. This also closes the HEAD variant of the CSRF bypass.
  if (method !== 'GET' && method !== 'POST') {
    return finalizeResponse(notFoundResponse())
  }

  const parsed = isParsedBody(elysiaBody) ? elysiaBody : EMPTY_PARSED
  const cookies = parseCookies(request.headers.get('cookie'))
  const csrf = readCsrfState(cookies)
  const pendingCookies: string[] = csrf.isNew && csrf.cookie ? [csrf.cookie] : []

  if (method === 'POST') {
    const submitted = extractCsrfToken(request, parsed.rawBody)
    if (!verifyCsrfToken(csrf.secret, submitted)) {
      return finalizeResponse(forbiddenResponse('Invalid CSRF token'), pendingCookies)
    }
  }

  if (method === 'GET' && isSameOriginGuardedRoute(route.path) && !isSameOriginRequest(request)) {
    return finalizeResponse(forbiddenResponse('Cross-origin request rejected'), pendingCookies)
  }

  const context = createContext({
    request,
    route,
    params,
    parsed,
    cookies,
    csrfToken: csrf.secret,
    activeTournament: getActiveTournament(),
    pendingCookies,
  })

  const handler = getHandler(route.handler)
  if (!handler) {
    console.warn(`[http] 501 Not Implemented: ${route.handler} (${method} ${route.path})`)
    return finalizeResponse(notImplementedResponse(route.handler), pendingCookies)
  }
  // Errors intentionally bubble to Elysia's onError (500 HTML + server log).
  const result = await handler(context)

  return finalizeResponse(await resolveHandlerResult(result, context), pendingCookies)
}

const app = new Elysia()
  // Static first (Adonis server middleware runs before the router).
  .onRequest(async ({ request }) => {
    try {
      return await handleStatic(request)
    } catch (error) {
      console.error('[static] failed to serve asset', error)
      return undefined
    }
  })
  // BodyParser replacement: form/multipart/JSON, 20 MB, empty-string→null.
  .onParse(async ({ request, contentType }) => parseRequestBody(request, contentType))
  .onError(({ code, error }) => {
    if (isHttpError(error)) return errorResponse(error.status, error.message)

    if (code === 'PARSE') {
      const cause = (error as { cause?: unknown }).cause
      if (isHttpError(cause)) return errorResponse(cause.status, cause.message)
      return errorResponse(400, 'Bad Request')
    }

    if (code === 'NOT_FOUND') return notFoundResponse()

    console.error('[http] unhandled error', error)
    return internalServerErrorResponse()
  })

// Mount the server-side slice of the frozen route table (method/path/handler
// from the legacy app). React-owned page GETs are served by `serveWebApp`.
for (const route of routes) {
  if (!isMountedRoute(route)) continue
  const handler = (elysiaContext: {
    request: Request
    params?: Record<string, string | undefined>
    body?: unknown
  }) => dispatch(route, elysiaContext.request, elysiaContext.params ?? {}, elysiaContext.body)

  if (route.method === 'GET') app.get(route.path, handler as never)
  else app.post(route.path, handler as never)
}

/** The underlying Elysia instance (handy for tests/health checks). */
export { app }

const HANDLERS_DIRECTORY = join(import.meta.dir, 'http', 'handlers')
let handlersPromise: Promise<string[]> | null = null

/**
 * Import every handler module once. Files are discovered at boot so phases can
 * add `src/http/handlers/<area>.ts` without editing this file (their write
 * scope excludes it). A broken module is logged and skipped so the server keeps
 * booting while parallel work is in flight.
 */
export function loadHandlers(): Promise<string[]> {
  if (!handlersPromise) handlersPromise = discoverHandlers()
  return handlersPromise
}

async function discoverHandlers(): Promise<string[]> {
  const files = collectHandlerFiles(HANDLERS_DIRECTORY)
  const loaded: string[] = []

  for (const file of files) {
    try {
      await import(pathToFileURL(file).href)
      loaded.push(relative(HANDLERS_DIRECTORY, file))
    } catch (error) {
      const label = relative(HANDLERS_DIRECTORY, file)
      // Production must not silently degrade a controller to the 501 fallback:
      // a broken module is a deployment bug, not an in-flight phase. Development
      // keeps the lenient behaviour so parallel work can boot.
      if (config.env === 'production') {
        throw new Error(`[handlers] failed to load ${label}: ${error instanceof Error ? error.message : String(error)}`, {
          cause: error,
        })
      }
      console.error(`[handlers] failed to load ${label}:`, error)
    }
  }

  if (loaded.length > 0) {
    console.log(`[handlers] loaded ${loaded.length} module(s): ${loaded.join(', ')}`)
  }
  return loaded
}

function collectHandlerFiles(directory: string): string[] {
  if (!existsSync(directory)) return []

  const files: string[] = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name)
    if (entry.isDirectory()) {
      files.push(...collectHandlerFiles(fullPath))
      continue
    }
    if (!entry.isFile() || !entry.name.endsWith('.ts')) continue
    if (entry.name.endsWith('.d.ts') || entry.name.endsWith('.test.ts') || entry.name.endsWith('.spec.ts')) {
      continue
    }
    files.push(fullPath)
  }
  return files.sort()
}

/**
 * The public entry point used by `Bun.serve` (and by tests through the started
 * server): ensures handlers are imported, runs Elysia, and applies the shield
 * security headers to every response (pages, static assets, errors).
 */
export async function handle(request: Request): Promise<Response> {
  await loadHandlers()

  // Optional gate (off unless APP_BASIC_AUTH is set): the legacy app had no
  // authentication and adding a login page would change the frozen UI, so this
  // is the documented way to protect an exposed deployment (see docs/SECURITY.md).
  if (!basicAuthAllows(request)) return basicAuthChallenge()

  // Additive JSON API (Phase 1). `handleApi` returns null for non-`/api/` paths,
  // so the frozen pipeline below keeps owning every legacy URL. It sits after
  // the Basic Auth gate so an exposed deployment protects the API too.
  const apiResponse = await handleApi(request)
  if (apiResponse) return finalizeResponse(apiResponse)

  // React SPA: serves `/app/*` plus every React-owned page URL (all page
  // patterns unless REACT_PAGES narrows them). Returns null for everything else
  // so the server-side route table keeps handling downloads/prints/POSTs.
  const webResponse = await serveWebApp(request)
  if (webResponse) return finalizeResponse(webResponse)

  let response: Response
  try {
    response = await app.fetch(request)
  } catch (error) {
    console.error('[http] request failed', error)
    response = internalServerErrorResponse()
  }
  return finalizeResponse(response)
}
