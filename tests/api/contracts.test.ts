/**
 * Shared contract tests: the envelope and tournament DTO are the API's public
 * wire format, so they are pinned here independently of any route.
 */
import { describe, expect, it } from 'bun:test'
import {
  apiErrorSchema,
  apiResponseSchema,
  apiSuccessResponse,
  apiErrorResponse,
  JSON_CONTENT_TYPE,
} from '../../shared/http'
import { tournamentListResponseSchema, tournamentRowSchema } from '../../shared/tournament'
import {
  API_ERROR_STATUS,
  ApiError,
  apiErrorFromUnknown,
  isApiError,
  toApiErrorBody,
} from '../../src/modules/errors'

const VALID_ROW = {
  id: 5,
  nama: 'Pra Porda 2021',
  tempat: 'Jakarta ',
  waktu: '21 - 28 Januari 2021',
  is_active: 1,
  jadwal_generated: 1,
  jadwal_seni_generated: 1,
} as const

describe('shared/tournament — DTO contract', () => {
  it('accepts a tournament row with exactly the seven exposed fields', () => {
    expect(tournamentRowSchema.parse(VALID_ROW)).toEqual(VALID_ROW)
  })

  it('accepts NULL tempat/waktu and rejects a boolean is_active', () => {
    expect(tournamentRowSchema.parse({ ...VALID_ROW, tempat: null, waktu: null }).tempat).toBeNull()
    expect(tournamentRowSchema.safeParse({ ...VALID_ROW, is_active: true }).success).toBe(false)
  })

  it('rejects extra columns so the DTO cannot leak a row field', () => {
    expect(tournamentRowSchema.safeParse({ ...VALID_ROW, logo_1: '/uploads/x.png' }).success).toBe(
      false,
    )
  })

  it('validates the list success envelope', () => {
    const response = tournamentListResponseSchema.parse({ data: { tournaments: [VALID_ROW] } })
    expect(response.data.tournaments).toHaveLength(1)
    expect(tournamentListResponseSchema.safeParse({ data: { tournaments: [{ id: '5' }] } }).success).toBe(
      false,
    )
  })
})

describe('shared/http — envelope helpers', () => {
  it('parameterises the success envelope', () => {
    const schema = apiResponseSchema(tournamentRowSchema)
    expect(schema.parse({ data: VALID_ROW }).data.id).toBe(5)
    expect(schema.safeParse({ data: null }).success).toBe(false)
  })

  it('builds a JSON success Response with the API content type', async () => {
    const response = apiSuccessResponse({ tournaments: [] }, 201)
    expect(response.status).toBe(201)
    expect(response.headers.get('content-type')).toBe(JSON_CONTENT_TYPE)
    expect(await response.json()).toEqual({ data: { tournaments: [] } })
  })

  it('builds a JSON error Response and merges extra headers', async () => {
    const response = apiErrorResponse({ code: 'NOT_FOUND', message: 'nope' }, 404, {
      allow: 'GET',
    })
    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toBe(JSON_CONTENT_TYPE)
    expect(response.headers.get('allow')).toBe('GET')
    expect(apiErrorSchema.parse(await response.json())).toEqual({
      error: { code: 'NOT_FOUND', message: 'nope' },
    })
  })

  it('rejects an unknown error code on the wire', () => {
    expect(apiErrorSchema.safeParse({ error: { code: 'TEAPOT', message: 'x' } }).success).toBe(false)
  })
})

describe('src/modules/errors — mapping', () => {
  it('maps every stable code to its HTTP status', () => {
    expect(API_ERROR_STATUS).toEqual({
      BAD_REQUEST: 400,
      VALIDATION: 422,
      FORBIDDEN: 403,
      NOT_FOUND: 404,
      METHOD_NOT_ALLOWED: 405,
      CONFLICT: 409,
      INTERNAL: 500,
    })
    for (const code of Object.keys(API_ERROR_STATUS) as (keyof typeof API_ERROR_STATUS)[]) {
      expect(new ApiError(code, 'x').status).toBe(API_ERROR_STATUS[code])
    }
  })

  it('builds the error envelope body', () => {
    expect(toApiErrorBody(new ApiError('BAD_REQUEST', 'bad input'))).toEqual({
      code: 'BAD_REQUEST',
      message: 'bad input',
    })
  })

  it('normalises unknown failures into a generic INTERNAL error', () => {
    const error = apiErrorFromUnknown(new Error('secret stack'))
    expect(isApiError(error)).toBe(true)
    expect(error.code).toBe('INTERNAL')
    expect(error.status).toBe(500)
    expect(error.message).toBe('Internal Server Error')
    expect(error.message).not.toContain('secret')
  })

  it('passes ApiError through untouched', () => {
    const original = new ApiError('NOT_FOUND', 'gone')
    expect(apiErrorFromUnknown(original)).toBe(original)
  })
})
