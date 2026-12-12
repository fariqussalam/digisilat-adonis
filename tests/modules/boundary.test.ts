/**
 * Error-boundary checks for the typed API: malformed input, unknown failures
 * and the guarantee that internal text (SQL, stack traces) never reaches the
 * client.
 */
import { describe, expect, it } from 'bun:test'
import { apiErrorSchema } from '../../shared/http'
import { createApiModule } from '../../src/modules/api'
import { importSeedIntoTemp } from '../db/helpers'

const ORIGIN = 'http://127.0.0.1:3333'

describe('typed API error boundary', () => {
  it('answers 400 BAD_REQUEST for a malformed JSON body', async () => {
    const imported = importSeedIntoTemp()
    try {
      const api = createApiModule({ database: () => imported.handle.db })
      const response = await api.fetch(
        new Request(`${ORIGIN}/api/tournaments`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{not json',
        }),
      )
      expect(response.status).toBe(400)
      const body = apiErrorSchema.parse(await response.json())
      expect(body.error.code).toBe('BAD_REQUEST')
    } finally {
      imported.close()
    }
  })

  it('turns an unexpected DB failure into a generic 500 without internals', async () => {
    const api = createApiModule({
      database: () => {
        throw new Error('SQLITE_ERROR: no such table: secret_internal')
      },
    })

    const response = await api.fetch(
      new Request(`${ORIGIN}/api/tournaments`, { headers: { accept: 'application/json' } }),
    )
    expect(response.status).toBe(500)
    const raw = await response.text()
    expect(raw).not.toContain('secret_internal')
    expect(raw).not.toContain('SQLITE_ERROR')
    const body = apiErrorSchema.parse(JSON.parse(raw))
    expect(body.error).toEqual({ code: 'INTERNAL', message: 'Internal Server Error' })
  })
})
