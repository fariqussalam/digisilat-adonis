/**
 * `GET /api/v2/csrf` bootstrap contract.
 *
 * The SPA needs the raw double-submit secret that the legacy forms put in
 * `_csrf`; the signed cookie is `secret.HMAC`. Pinned here:
 *
 * - first call -> 200 `{ data: { token } }` + `Set-Cookie: csrf-secret=...`;
 * - the token is the cookie secret, never the HMAC signature;
 * - a valid cookie -> same token, no new cookie (no rotation per request);
 * - a tampered/legacy cookie -> a fresh secret + a new cookie;
 * - POST -> 405 with `Allow: GET` (route-table behaviour, not hand-rolled).
 */
import { describe, expect, it } from 'bun:test'
import { csrfResponseSchema } from '../../shared/csrf'
import { apiErrorSchema, JSON_CONTENT_TYPE } from '../../shared/http'
import { CSRF_PATH, handleApi } from '../support/api'

const SECRET_PATTERN = /^[0-9a-f]{32}$/
const SIGNATURE_PATTERN = /^[0-9a-f]{64}$/

function csrfRequest(init: RequestInit = {}, path = CSRF_PATH): Request {
  return new Request(`http://localhost${path}`, init)
}

async function callCsrf(init: RequestInit = {}, path = CSRF_PATH): Promise<Response> {
  const response = await handleApi(csrfRequest(init, path))
  expect(response).not.toBeNull()
  return response as Response
}

/** `csrf-secret=<secret>.<signature>` from the response, without attributes. */
function cookiePair(response: Response): string {
  const header = response.headers.get('set-cookie')
  expect(header).not.toBeNull()
  return (header as string).split(';')[0].trim()
}

interface ParsedBody {
  text: string
  token: string
}

async function readBody(response: Response): Promise<ParsedBody> {
  expect(response.headers.get('content-type')).toBe(JSON_CONTENT_TYPE)
  const text = await response.text()
  const parsed = csrfResponseSchema.parse(JSON.parse(text))
  return { text, token: parsed.data.token }
}

describe('GET /api/v2/csrf — bootstrap', () => {
  it('mints a secret, sets the signed cookie and returns the secret as the token', async () => {
    const response = await callCsrf()
    expect(response.status).toBe(200)

    const pair = cookiePair(response)
    const [name, value] = pair.split('=')
    expect(name).toBe('csrf-secret')
    const [secret, signature] = value.split('.')
    expect(secret).toMatch(SECRET_PATTERN)
    expect(signature).toMatch(SIGNATURE_PATTERN)

    const { text, token } = await readBody(response)
    expect(token).toBe(secret)
    // Never expose the HMAC signature (the cookie is server-side only).
    expect(text).not.toContain(signature)
    expect(token).not.toContain('.')
  })

  it('reuses a valid cookie: same token, no new Set-Cookie', async () => {
    const first = await callCsrf()
    const cookie = cookiePair(first)
    const firstToken = (await readBody(first)).token
    expect(firstToken).toMatch(SECRET_PATTERN)

    const second = await callCsrf({ headers: { cookie } })
    expect(second.status).toBe(200)
    expect(second.headers.get('set-cookie')).toBeNull()
    expect((await readBody(second)).token).toBe(firstToken)
  })

  it('mints a new secret when the cookie signature is tampered with', async () => {
    const first = await callCsrf()
    const [name, value] = cookiePair(first).split('=')
    const [secret, signature] = value.split('.')
    const last = signature.slice(-1)
    const tamperedSignature = signature.slice(0, -1) + (last === '0' ? '1' : '0')
    const tampered = `${name}=${secret}.${tamperedSignature}`

    const response = await callCsrf({ headers: { cookie: tampered } })
    expect(response.status).toBe(200)

    const newCookie = cookiePair(response)
    expect(newCookie).not.toBe(tampered)
    const newSecret = newCookie.split('=')[1].split('.')[0]
    const { token } = await readBody(response)
    expect(token).not.toBe(secret)
    expect(token).toBe(newSecret)
  })

  it('mints a new secret for a legacy unsigned / garbage cookie', async () => {
    const response = await callCsrf({
      headers: { cookie: 'csrf-secret=deadbeefdeadbeefdeadbeefdeadbeef' },
    })
    expect(response.status).toBe(200)
    expect(cookiePair(response)).not.toBe('csrf-secret=deadbeefdeadbeefdeadbeefdeadbeef')
    expect((await readBody(response)).token).toMatch(SECRET_PATTERN)
  })

  it('works through the trailing-slash normalisation', async () => {
    const response = await callCsrf({}, `${CSRF_PATH}/`)
    expect(response.status).toBe(200)
    expect(cookiePair(response)).toContain('csrf-secret=')
  })
})

describe('GET /api/v2/csrf — method handling', () => {
  it('answers 405 with Allow: GET for POST', async () => {
    const response = await callCsrf({ method: 'POST' })
    expect(response.status).toBe(405)
    expect(response.headers.get('allow')).toBe('GET, HEAD')
    expect(response.headers.get('content-type')).toBe(JSON_CONTENT_TYPE)

    const body = apiErrorSchema.parse(await response.json())
    expect(body.error.code).toBe('METHOD_NOT_ALLOWED')
  })
})

describe('shared/csrf — response contract', () => {
  it('requires a non-empty token and rejects any extra field', () => {
    expect(csrfResponseSchema.safeParse({ data: { token: 'abc' } }).success).toBe(true)
    expect(csrfResponseSchema.safeParse({ data: { token: '' } }).success).toBe(false)
    expect(csrfResponseSchema.safeParse({ data: { token: 'abc', signature: 'deadbeef' } }).success).toBe(
      false,
    )
  })
})
