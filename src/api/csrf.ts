/**
 * `GET /api/v2/csrf` — bootstrap the double-submit token for the SPA.
 *
 * The legacy pages get their token from the server-rendered markup
 * (`data-csrf`); once a page is cut over the SPA has no markup, so it asks for
 * the same secret here. Reuses the exact cookie/token machinery the legacy
 * forms use:
 *
 *   - `parseCookies(Cookie)` -> `readCsrfState()` verifies the signed cookie,
 *     mints a fresh 128-bit secret when missing/tampered, and returns the
 *     `Set-Cookie` value to send;
 *   - the JSON body carries only `state.secret` — never the HMAC signature;
 *   - a repeat call with a valid cookie returns the same token and does not
 *     rotate the cookie.
 *
 * Unlike the screen modules this handler needs request headers and writes a
 * response header, so it returns a `Response` directly; `handleApi` passes
 * responses through untouched (see `src/api/index.ts`).
 */
import { csrfResponseSchema, type CsrfResponse } from '../../shared/csrf'
import { jsonResponse } from '../../shared/http'
import { parseCookies } from '../http/cookies'
import { readCsrfState } from '../http/csrf'

/** Versioned path owned by this route module. */
export const CSRF_PATH = '/api/v2/csrf'

export function loadCsrfBootstrap(request?: Request): Response {
  const state = readCsrfState(parseCookies(request?.headers.get('cookie')))

  const body: CsrfResponse = csrfResponseSchema.parse({
    data: { token: state.secret },
  })

  // The token is per-cookie state: never let a shared cache store it.
  const headers: Record<string, string> = { 'cache-control': 'no-store' }
  if (state.isNew && state.cookie) headers['set-cookie'] = state.cookie

  return jsonResponse(body, 200, headers)
}
