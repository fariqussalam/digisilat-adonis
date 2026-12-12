/**
 * Realtime v2 tokens — mint/verify unit tests plus the HTTP token endpoint
 * (`GET /api/v2/live/token`) against a real seeded DB.
 *
 * Contract sources: `shared/live-v2.ts` (claims, TTL, response schema) and
 * `docs/REALTIME_V2.md` §3. Auth is deferred, so these are capability tokens:
 * the tests pin the *binding* (match/type/role/judgeNo) and the rejection of
 * tampered/expired/malformed values, not user identity.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { handleApi } from '../support/api'
import { mintLiveToken, verifyLiveToken } from '../../src/realtime/v2/token'
import {
  LIVE_TOKEN_PATH,
  LIVE_TOKEN_TTL_SECONDS,
  liveTokenResponseSchema,
  type LiveTokenClaims,
} from '../../shared/live-v2'
import { importSeedIntoTemp, type TempImport } from '../db/helpers'

const CLAIMS = {
  matchId: 13,
  type: 'tanding' as const,
  role: 'juri' as const,
  judgeNo: 2,
}

function base64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

function fixedNow(): number {
  return Date.UTC(2026, 11, 11, 7, 0, 0)
}

/* ------------------------------------------------------------------------- */
/* Unit: mint / verify                                                       */
/* ------------------------------------------------------------------------- */

describe('live token mint/verify', () => {
  it('mints claims with the 8 h TTL and verifies them back', () => {
    const now = fixedNow()
    const minted = mintLiveToken(CLAIMS, { now })

    expect(minted.expiresAt).toBe(Math.floor(now / 1000) + LIVE_TOKEN_TTL_SECONDS)
    expect(minted.claims satisfies LiveTokenClaims).toEqual({
      v: 2,
      matchId: 13,
      type: 'tanding',
      role: 'juri',
      judgeNo: 2,
      exp: minted.expiresAt,
    })
    expect(verifyLiveToken(minted.token, { now })).toEqual(minted.claims)
  })

  it('returns a shape that satisfies the shared response schema', () => {
    const minted = mintLiveToken(CLAIMS)
    const parsed = liveTokenResponseSchema.parse({
      token: minted.token,
      expiresAt: minted.expiresAt,
      claims: { matchId: CLAIMS.matchId, type: CLAIMS.type, role: CLAIMS.role, judgeNo: CLAIMS.judgeNo },
    })
    expect(parsed.claims.judgeNo).toBe(2)
  })

  it('binds the judge number into the token', () => {
    const one = mintLiveToken({ ...CLAIMS, judgeNo: 1 })
    const five = mintLiveToken({ ...CLAIMS, judgeNo: 5 })
    expect(verifyLiveToken(one.token)?.judgeNo).toBe(1)
    expect(verifyLiveToken(five.token)?.judgeNo).toBe(5)
    expect(one.token).not.toBe(five.token)
  })

  it('omits judgeNo for roles that are not juri', () => {
    const minted = mintLiveToken({ matchId: 13, type: 'tanding', role: 'dewan' })
    expect(minted.claims).not.toHaveProperty('judgeNo')
    expect(verifyLiveToken(minted.token)).toEqual(minted.claims)
  })

  it('rejects a tampered claims payload (signature covers the segment)', () => {
    const minted = mintLiveToken(CLAIMS)
    const [payload, signature] = minted.token.split('.') as [string, string]
    const forgedPayload = base64urlJson({ ...(JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8'),
    ) as LiveTokenClaims), matchId: 14, judgeNo: 4 })
    expect(verifyLiveToken(`${forgedPayload}.${signature}`)).toBeNull()
  })

  it('rejects a tampered signature', () => {
    const minted = mintLiveToken(CLAIMS)
    const token = minted.token
    const last = token.at(-1)!
    const replacement = last === 'A' ? 'B' : 'A'
    expect(verifyLiveToken(`${token.slice(0, -1)}${replacement}`)).toBeNull()
  })

  it('rejects an expired token', () => {
    const minted = mintLiveToken(CLAIMS, {
      now: Date.now() - (LIVE_TOKEN_TTL_SECONDS + 60) * 1000,
    })
    expect(minted.claims.exp).toBeLessThan(Math.floor(Date.now() / 1000))
    expect(verifyLiveToken(minted.token)).toBeNull()
  })

  it('rejects malformed tokens without throwing', () => {
    for (const token of ['', 'abc', 'a.b.c', '.signature', 'payload.', '!!!.???', 'eyJhIjoxfQ']) {
      expect(verifyLiveToken(token)).toBeNull()
    }
  })
})

/* ------------------------------------------------------------------------- */
/* HTTP endpoint                                                             */
/* ------------------------------------------------------------------------- */

describe('GET /api/v2/live/token', () => {
  let imported: TempImport

  beforeAll(() => {
    imported = importSeedIntoTemp()
  })

  afterAll(() => {
    imported.close()
  })

  async function get(path: string): Promise<Response> {
    const response = await handleApi(new Request(`http://localhost${path}`), {
      database: imported.handle.db,
    })
    expect(response).not.toBeNull()
    return response as Response
  }

  async function errorBody(response: Response): Promise<{ error: { code: string; message: string } }> {
    return (await response.json()) as { error: { code: string; message: string } }
  }

  it('is registered at LIVE_TOKEN_PATH', async () => {
    const response = await get(
      `${LIVE_TOKEN_PATH}?type=tanding&matchId=13&role=juri&judgeNo=3`,
    )
    expect(response.status).toBe(200)
  })

  it('mints a tanding judge token in the standard `{ data }` envelope', async () => {
    const response = await get(
      `${LIVE_TOKEN_PATH}?type=tanding&matchId=13&role=juri&judgeNo=3`,
    )
    expect(response.status).toBe(200)

    const body = (await response.json()) as { data: unknown }
    const data = liveTokenResponseSchema.parse(body.data)
    expect(data.claims).toEqual({ matchId: 13, type: 'tanding', role: 'juri', judgeNo: 3 })

    const verified = verifyLiveToken(data.token)
    expect(verified).not.toBeNull()
    expect(verified).toMatchObject({ v: 2, ...data.claims })
    expect(data.expiresAt).toBe(verified!.exp)
    const expected = Math.floor(Date.now() / 1000) + LIVE_TOKEN_TTL_SECONDS
    expect(Math.abs(data.expiresAt - expected)).toBeLessThanOrEqual(2)
  })

  it('mints a seni (tunggal) token for a real pertandingan_seni row', async () => {
    const response = await get(`${LIVE_TOKEN_PATH}?type=tunggal&matchId=4&role=juri&judgeNo=1`)
    expect(response.status).toBe(200)
    const data = liveTokenResponseSchema.parse(((await response.json()) as { data: unknown }).data)
    expect(data.claims).toEqual({ matchId: 4, type: 'tunggal', role: 'juri', judgeNo: 1 })
  })

  it('drops judgeNo for non-juri roles', async () => {
    const response = await get(
      `${LIVE_TOKEN_PATH}?type=tanding&matchId=13&role=dewan&judgeNo=2`,
    )
    expect(response.status).toBe(200)
    const data = liveTokenResponseSchema.parse(((await response.json()) as { data: unknown }).data)
    expect(data.claims).toEqual({ matchId: 13, type: 'tanding', role: 'dewan' })
    expect(verifyLiveToken(data.token)).not.toHaveProperty('judgeNo')
  })

  it('answers 400 INVALID_PAYLOAD for a juri token without judgeNo', async () => {
    const response = await get(`${LIVE_TOKEN_PATH}?type=tanding&matchId=13&role=juri`)
    expect(response.status).toBe(400)
    expect((await errorBody(response)).error.code).toBe('INVALID_PAYLOAD')
  })

  it('answers 400 INVALID_PAYLOAD for unknown type/role and bad ids', async () => {
    for (const query of [
      'type=unknown&matchId=13&role=juri&judgeNo=1',
      'type=tanding&matchId=13&role=wasit&judgeNo=1',
      'type=tanding&matchId=abc&role=juri&judgeNo=1',
      'type=tanding&matchId=-2&role=juri&judgeNo=1',
      'type=tanding&matchId=13&role=juri&judgeNo=9',
    ]) {
      const response = await get(`${LIVE_TOKEN_PATH}?${query}`)
      expect(response.status).toBe(400)
      expect((await errorBody(response)).error.code).toBe('INVALID_PAYLOAD')
    }
  })

  it('answers 404 UNKNOWN_MATCH when the row does not exist', async () => {
    for (const query of [
      'type=tanding&matchId=99999&role=juri&judgeNo=1',
      // id 13 is a tanding match; there is no pertandingan_seni with that id
      'type=tunggal&matchId=13&role=juri&judgeNo=1',
    ]) {
      const response = await get(`${LIVE_TOKEN_PATH}?${query}`)
      expect(response.status).toBe(404)
      expect((await errorBody(response)).error.code).toBe('UNKNOWN_MATCH')
    }
  })

  it('rejects unsupported methods through the API seam', async () => {
    const response = await handleApi(
      new Request(`http://localhost${LIVE_TOKEN_PATH}`, { method: 'POST' }),
      { database: imported.handle.db },
    )
    expect(response?.status).toBe(405)
  })
})
