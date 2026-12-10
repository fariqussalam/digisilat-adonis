/**
 * Optional Basic Auth gate (off by default; enabled with APP_BASIC_AUTH).
 * The legacy app had no auth and the UI cannot grow a login page, so this is
 * the documented way to protect an exposed deployment.
 */
import { describe, expect, it } from 'bun:test'
import { basicAuthAllows, basicAuthChallenge } from '../../src/http/basic-auth'

function request(headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/', { headers })
}

function basic(user: string, pass: string): string {
  return `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`
}

describe('basic auth gate', () => {
  it('is a no-op when disabled', () => {
    expect(basicAuthAllows(request())).toBe(true)
  })

  it('accepts matching credentials', () => {
    expect(basicAuthAllows(request({ authorization: basic('admin', 's3cret') }), 'admin:s3cret')).toBe(true)
  })

  it('rejects wrong password, wrong user, missing and malformed headers', () => {
    expect(basicAuthAllows(request({ authorization: basic('admin', 'nope') }), 'admin:s3cret')).toBe(false)
    expect(basicAuthAllows(request({ authorization: basic('root', 's3cret') }), 'admin:s3cret')).toBe(false)
    expect(basicAuthAllows(request(), 'admin:s3cret')).toBe(false)
    expect(basicAuthAllows(request({ authorization: 'Bearer abc' }), 'admin:s3cret')).toBe(false)
    expect(basicAuthAllows(request({ authorization: 'Basic !!!not-base64' }), 'admin:s3cret')).toBe(false)
  })

  it('answers 401 with the Basic challenge and no body leakage', async () => {
    const response = basicAuthChallenge()
    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toContain('Basic realm="DigiSilat"')
    expect(await response.text()).toBe('Unauthorized')
  })
})
