/**
 * Response construction and the header contract the frozen UI depends on
 * (docs/audit/01-http-routes.md §13):
 *
 * - HTML: `text/html; charset=utf-8`
 * - JSON: `application/json; charset=utf-8`
 * - redirects: **302** (Adonis `response.route` / `response.redirect`)
 * - shield security headers on every matched response, **no CSP**:
 *   `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
 *   `X-Download-Options: noopen`, `X-XSS-Protection: 1; mode=block`
 */
import { isHttpError } from './errors'

export const HTML_CONTENT_TYPE = 'text/html; charset=utf-8'
export const JSON_CONTENT_TYPE = 'application/json; charset=utf-8'
export const TEXT_CONTENT_TYPE = 'text/plain; charset=utf-8'

/** Legacy shield headers (config/shield.js:81-123). CSP is intentionally absent. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'X-Download-Options': 'noopen',
  'X-XSS-Protection': '1; mode=block',
}

export function htmlResponse(markup: string, status = 200): Response {
  return new Response(markup, {
    status,
    headers: { 'content-type': HTML_CONTENT_TYPE },
  })
}

export function jsonResponse(data: unknown, status = 200): Response {
  const body = data === undefined ? '' : JSON.stringify(data)
  return new Response(body, {
    status,
    headers: { 'content-type': JSON_CONTENT_TYPE },
  })
}

export function textResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': TEXT_CONTENT_TYPE },
  })
}

/**
 * Adonis `response.route(name, params)` / `response.redirect(path)` → 302 with
 * an empty body. AJAX callers rely on transparent redirect following.
 */
export function redirectResponse(location: string, status = 302): Response {
  return new Response(null, {
    status,
    headers: { location },
  })
}

const STATUS_TITLES: Readonly<Record<number, string>> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  413: 'Payload Too Large',
  500: 'Internal Server Error',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Minimal HTML error page (the legacy default handler's shape; no stack trace). */
export function errorPage(status: number, message?: string): string {
  const title = STATUS_TITLES[status] ?? 'Error'
  const detail = message && message !== title ? `<p>${escapeHtml(message)}</p>` : ''
  return [
    '<!DOCTYPE html>',
    '<html>',
    '<head><meta charset="utf-8"><title>',
    `${status} - ${title}`,
    '</title></head>',
    '<body>',
    `<h1>${status} - ${title}</h1>`,
    detail,
    '</body>',
    '</html>',
  ].join('')
}

export function errorResponse(status: number, message?: string): Response {
  return htmlResponse(errorPage(status, message), status)
}

export function badRequestResponse(message = 'Bad Request'): Response {
  return errorResponse(400, message)
}

export function forbiddenResponse(message = 'Forbidden'): Response {
  return errorResponse(403, message)
}

export function notFoundResponse(message = 'Not Found'): Response {
  return errorResponse(404, message)
}

export function internalServerErrorResponse(): Response {
  return errorResponse(500, 'Internal Server Error')
}

/**
 * 501 while a controller handler has not landed yet. The body names the missing
 * `Controller.action` (also logged server-side) so phases can be filled in
 * incrementally without 500s (task P0.2 acceptance).
 */
export function notImplementedResponse(handlerName: string): Response {
  return textResponse(`501 Not Implemented: ${handlerName}`, 501)
}

/** Turn any thrown value into the response the pipeline should send. */
export function responseFromError(error: unknown): Response {
  if (isHttpError(error)) return errorResponse(error.status, error.message)
  return internalServerErrorResponse()
}

function setCookiesFrom(headers: Headers): string[] {
  const withGetter = headers as Headers & { getSetCookie?: () => string[] }
  if (typeof withGetter.getSetCookie === 'function') {
    return withGetter.getSetCookie()
  }
  const combined = headers.get('set-cookie')
  if (!combined) return []
  // Best-effort split for runtimes without getSetCookie().
  return combined.split(/,(?=[^;,]+=)/).map((value) => value.trim())
}

/**
 * Clone a response with the shield security headers, preserving cookies and
 * streaming bodies. Used for every response leaving the app (pages, static
 * assets, errors) so the header contract is uniform.
 */
export function finalizeResponse(response: Response, cookies: readonly string[] = []): Response {
  const headers = new Headers()
  for (const [name, value] of response.headers) {
    if (name.toLowerCase() === 'set-cookie') continue
    headers.set(name, value)
  }

  for (const cookie of setCookiesFrom(response.headers)) headers.append('set-cookie', cookie)
  for (const cookie of cookies) headers.append('set-cookie', cookie)

  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value)
  }

  const bodyless = response.status === 101 || response.status === 204 || response.status === 205 || response.status === 304
  return new Response(bodyless ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}
