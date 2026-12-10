/**
 * `handleApi` routing behaviour: the legacy pipeline depends on this function
 * never throwing and on it returning `null` outside `/api/`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { apiErrorSchema, JSON_CONTENT_TYPE } from '../../shared/http'
import { handleApi } from '../../src/api'
import type { Db } from '../../src/db/client'
import { importSeedIntoTemp, type TempImport } from '../db/helpers'

const SCREEN = '/api/v2/screens/tournaments'

let imported: TempImport

beforeAll(() => {
  imported = importSeedIntoTemp()
})

afterAll(() => {
  imported.close()
})

function apiRequest(path: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost${path}`, init)
}

async function readError(response: Response) {
  expect(response.headers.get('content-type')).toBe(JSON_CONTENT_TYPE)
  return apiErrorSchema.parse(await response.json())
}

describe('handleApi — non-API paths fall through', () => {
  for (const path of ['/', '/tournament', '/api', '/apix', '/api-v2/x', '/public/js/app.js']) {
    it(`returns null for ${path}`, async () => {
      expect(await handleApi(apiRequest(path), { database: imported.handle.db })).toBeNull()
    })
  }
})

describe('handleApi — unknown /api/* → 404 JSON', () => {
  it('answers 404 with the error envelope for an unknown path', async () => {
    const response = await handleApi(apiRequest('/api/v2/screens/kelas'), {
      database: imported.handle.db,
    })
    expect(response).not.toBeNull()
    expect(response!.status).toBe(404)
    expect(await readError(response!)).toEqual({
      error: { code: 'NOT_FOUND', message: expect.stringContaining('/api/v2/screens/kelas') },
    })
  })

  it('answers the same envelope for an unknown method-path combination', async () => {
    const response = await handleApi(apiRequest('/api/v1/screens/tournaments'), {
      database: imported.handle.db,
    })
    expect(response!.status).toBe(404)
    expect((await readError(response!)).error.code).toBe('NOT_FOUND')
  })
})

describe('handleApi — wrong method on a known path → 405 JSON', () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']) {
    it(`answers 405 for ${method}`, async () => {
      const response = await handleApi(apiRequest(SCREEN, { method }), {
        database: imported.handle.db,
      })
      expect(response).not.toBeNull()
      expect(response!.status).toBe(405)
      expect(response!.headers.get('allow')).toBe('GET')
      expect(await readError(response!)).toEqual({
        error: { code: 'METHOD_NOT_ALLOWED', message: expect.stringContaining(method) },
      })
    })
  }
})

describe('handleApi — uncaught failures → 500 JSON without internals', () => {
  it('converts a database crash into a generic INTERNAL envelope', async () => {
    const failing = {
      select() {
        throw new Error('boom: SELECT * FROM tournament failed')
      },
    } as unknown as Db

    const response = await handleApi(apiRequest(SCREEN), { database: failing })
    expect(response).not.toBeNull()
    expect(response!.status).toBe(500)
    expect(response!.headers.get('content-type')).toBe(JSON_CONTENT_TYPE)

    const text = await response!.text()
    expect(text).not.toContain('boom')
    expect(text).not.toContain('SELECT')
    expect(apiErrorSchema.parse(JSON.parse(text))).toEqual({
      error: { code: 'INTERNAL', message: 'Internal Server Error' },
    })
  })
})
