/**
 * Shared HTTP helpers for the typed JSON API (`src/modules/**`).
 *
 * The old `/api/v2` matcher decided everything itself; the Elysia modules share
 * these small functions instead so every resource gets the same security and
 * error behaviour:
 *
 *   - `guardUnsafeRequest` — same-origin check + CSRF double-submit on every
 *     unsafe method (POST/PATCH/PUT/DELETE). GET/HEAD stay token-free, exactly
 *     like the legacy shield configuration.
 *   - `validationFields` — turn an Elysia ValidationError into the `fields`
 *     object of the shared error envelope.
 *   - `allowedMethodsForPath` — used only to answer 405 with an `Allow` header;
 *     routing itself is Elysia's.
 */
import type { ApiErrorFields } from '../../shared/http'
import type { z } from 'zod'
import { apiErrorResponse } from '../../shared/http'
import { ApiError, toApiErrorBody } from '../api/errors'
import { parseCookies } from '../http/cookies'
import { CSRF_HEADER_NAME, readCsrfState, verifyCsrfToken } from '../http/csrf'
import { isSameOriginRequest } from '../http/guards'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * Reject an unsafe request that did not come from the app's own origin or did
 * not carry the CSRF token paired with its signed cookie.
 *
 * Throws `ApiError('FORBIDDEN')`; Elysia's `onError` renders the envelope.
 */
export function guardUnsafeRequest(request: Request): void {
  const method = request.method.toUpperCase()
  if (SAFE_METHODS.has(method)) return

  if (!isSameOriginRequest(request)) {
    throw new ApiError('FORBIDDEN', 'Cross-origin request rejected')
  }

  const state = readCsrfState(parseCookies(request.headers.get('cookie')))
  const submitted = request.headers.get(CSRF_HEADER_NAME)?.trim() ?? null
  if (!verifyCsrfToken(state.secret, submitted)) {
    throw new ApiError('FORBIDDEN', 'Invalid CSRF token')
  }
}

/** Map an Elysia ValidationError's `all` issues to `{ field: [message] }`. */
export function validationFields(error: unknown): ApiErrorFields | undefined {
  const issues = (error as { all?: ReadonlyArray<{ path?: unknown; message?: unknown }> }).all
  if (!Array.isArray(issues) || issues.length === 0) return undefined

  const fields: Record<string, string[]> = {}
  for (const issue of issues) {
    const rawPath = typeof issue.path === 'string' ? issue.path : ''
    const field = rawPath.replace(/^\/+/, '').replace(/\./g, '/') || '_'
    const message = typeof issue.message === 'string' && issue.message ? issue.message : 'Nilai tidak valid.'
    ;(fields[field] ??= []).push(message)
  }
  return fields
}

/**
 * Map a zod validation failure to `{ field: [message] }`.
 *
 * Used where a body cannot go through Elysia's schema hook (multipart), so the
 * error shape stays identical to an automatic validation failure.
 */
export function zodFieldErrors(error: z.ZodError): ApiErrorFields {
  const fields: Record<string, string[]> = {}
  for (const issue of error.issues) {
    const field = issue.path.length > 0 ? issue.path.join('/') : '_'
    ;(fields[field] ??= []).push(issue.message || 'Nilai tidak valid.')
  }
  return fields
}

/** Render an `ApiError` as the shared `{ error }` envelope. */
export function apiErrorToResponse(error: ApiError): Response {
  return apiErrorResponse(toApiErrorBody(error), error.status)
}

export interface RouteShape {
  readonly method: string
  readonly path: string
}

const METHOD_ORDER = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const

/**
 * Methods allowed on `pathname` by the given Elysia route table, ignoring
 * `ALL` (a catch-all already matched, so a NOT_FOUND cannot be about it).
 *
 * This is diagnostics for the 405 response only — dispatch is Elysia's router.
 */
export function allowedMethodsForPath(
  routes: readonly RouteShape[],
  pathname: string,
): string[] {
  const requested = normalise(pathname)
  const allowed = new Set<string>()

  for (const route of routes) {
    if (route.method === 'ALL') continue
    if (!pathMatches(route.path, requested)) continue
    allowed.add(route.method)
    if (route.method === 'GET') allowed.add('HEAD')
  }

  return METHOD_ORDER.filter((method) => allowed.has(method))
}

function normalise(path: string): string {
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path
}

/** Segment match with `:param` (one segment) and `*` (rest) support. */
function pathMatches(pattern: string, pathname: string): boolean {
  const want = normalise(pattern).split('/').filter(Boolean)
  const have = normalise(pathname).split('/').filter(Boolean)

  for (let i = 0; i < want.length; i += 1) {
    const segment = want[i]!
    if (segment === '*') return true
    if (have[i] === undefined) return false
    if (segment.startsWith(':')) continue
    if (segment !== have[i]) return false
  }

  return want.length === have.length
}
