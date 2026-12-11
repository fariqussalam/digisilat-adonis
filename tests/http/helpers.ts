/**
 * Shared helpers for the HTTP core tests.
 *
 * Every suite starts the real `Bun.serve` listener on an ephemeral port (the
 * acceptance path is `startServer`, not a mock) with the realtime engine
 * disabled: these tests cover the HTTP surface, and the Socket.IO engine has its
 * own suite. The engine is still route-mounted in `server.ts`.
 */
import { startServer, type StartedServer, type StartServerOptions } from '../../src/server'

export interface TestServer {
  started: StartedServer
  baseUrl: string
}

export async function startTestServer(options: StartServerOptions = {}): Promise<TestServer> {
  const started = await startServer({ port: 0, realtime: false, ...options })
  return { started, baseUrl: `http://127.0.0.1:${started.server.port}` }
}

export interface CsrfBootstrap {
  token: string
  /** `Cookie` header value carrying the signed `csrf-secret` cookie. */
  cookie: string
  response: Response
}

/**
 * Ask the SPA CSRF bootstrap (`GET /api/v2/csrf`) for the token + signed cookie.
 *
 * Pages are React now, so there is no server-rendered `data-csrf` markup to
 * scrape; this is the same cookie/token pair the SPA uses for form POSTs.
 */
export async function bootstrapCsrf(baseUrl: string): Promise<CsrfBootstrap> {
  const response = await fetch(`${baseUrl}/api/v2/csrf`)
  const body = (await response.json()) as { data: { token: string } }
  const token = body.data.token

  const setCookies =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie') ?? '']
  const cookie = setCookies
    .filter(Boolean)
    .map((value) => value.split(';')[0])
    .join('; ')

  return { token, cookie, response }
}

/** POST an urlencoded form (the shape all legacy forms/jQuery calls use). */
export function formPost(
  baseUrl: string,
  path: string,
  fields: Record<string, string>,
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      ...headers,
    },
    body: new URLSearchParams(fields).toString(),
  })
}
