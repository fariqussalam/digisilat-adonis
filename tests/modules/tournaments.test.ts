/**
 * Typed tournaments API — route-level tests against a disposable imported seed.
 *
 * The module under test is the real Elysia composition (`createApiModule`), not
 * a mock: params/body validation, CSRF/origin guards, the shared error
 * envelope, the 405 diagnostic and the legacy `/api/v2` fallback all run.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import {
  TOURNAMENTS_API_PATH,
  tournamentApiPath,
  tournamentCommandResponseSchema,
  tournamentDetailResponseSchema,
  tournamentListResponseSchema,
} from '../../shared/tournament'
import { apiErrorSchema } from '../../shared/http'
import { createApiModule } from '../../src/modules/api'
import { importSeedIntoTemp, type TempImport } from '../db/helpers'

const ORIGIN = 'http://127.0.0.1:3333'

let imported: TempImport
let api: ReturnType<typeof createApiModule>
let uploadsDir: string

beforeEach(() => {
  imported = importSeedIntoTemp()
  uploadsDir = mkdtempSync(join(tmpdir(), 'digisilat-uploads-'))
  api = createApiModule({ database: () => imported.handle.db, uploadsDirectory: uploadsDir })
})

afterEach(() => {
  imported.close()
  rmSync(uploadsDir, { recursive: true, force: true })
})

interface RequestOptions {
  token?: string
  cookie?: string
  body?: unknown
  origin?: string
}

function request(method: string, path: string, options: RequestOptions = {}): Request {
  const headers = new Headers({ accept: 'application/json' })
  if (options.body !== undefined) headers.set('content-type', 'application/json')
  if (options.token) headers.set('x-csrf-token', options.token)
  if (options.cookie) headers.set('cookie', options.cookie)
  if (options.origin) headers.set('origin', options.origin)
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
}

async function call(method: string, path: string, options: RequestOptions = {}): Promise<Response> {
  return api.fetch(request(method, path, options))
}

interface Session {
  token: string
  cookie: string
}

/** Bootstrap the double-submit token through the legacy endpoint. */
async function openSession(): Promise<Session> {
  const response = await call('GET', '/api/v2/csrf')
  expect(response.status).toBe(200)
  const body = (await response.json()) as { data: { token: string } }
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .find((value) => value.startsWith('csrf-secret='))
  if (!cookie) throw new Error('csrf-secret cookie was not set')
  return { token: body.data.token, cookie }
}

async function json<T>(response: Response, schema: { safeParse: (value: unknown) => { success: boolean; data?: T } }): Promise<T> {
  const payload: unknown = await response.json()
  const parsed = schema.safeParse(payload)
  if (!parsed.success || parsed.data === undefined) {
    throw new Error(`unexpected response body: ${JSON.stringify(payload)}`)
  }
  return parsed.data
}

describe('GET /api/tournaments', () => {
  it('returns the seeded list in ascending id order with exactly the DTO fields', async () => {
    const response = await call('GET', TOURNAMENTS_API_PATH)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/json')

    const body = await json(response, tournamentListResponseSchema)
    expect(body.data.tournaments.map((row) => row.id)).toEqual([5, 6, 10])
    expect(body.data.tournaments[0]).toEqual({
      id: 5,
      nama: 'Piala Contoh',
      tempat: 'Tangerang',
      waktu: '2026',
      is_active: 1,
      jadwal_generated: 1,
      jadwal_seni_generated: 1,
    })
  })

})

describe('GET /api/tournaments/:id', () => {
  it('returns the detail row including logos and scheduling counters', async () => {
    const response = await call('GET', tournamentApiPath(5))
    expect(response.status).toBe(200)
    const body = await json(response, tournamentDetailResponseSchema)
    expect(body.data.tournament).toMatchObject({
      id: 5,
      nama: 'Piala Contoh',
      is_active: 1,
      jadwal_generated: 1,
    })
    expect(body.data.tournament.logo_1).toBe(null)
  })

  it('answers 404 NOT_FOUND for a missing row', async () => {
    const response = await call('GET', tournamentApiPath(9999))
    expect(response.status).toBe(404)
    const body = await json(response, apiErrorSchema)
    expect(body.error.code).toBe('NOT_FOUND')
    expect(body.error.message).toBe('Turnamen tidak ditemukan.')
  })

  it('answers 422 VALIDATION with a field message for a non-numeric id', async () => {
    const response = await call('GET', tournamentApiPath('abc'))
    expect(response.status).toBe(422)
    const body = await json(response, apiErrorSchema)
    expect(body.error.code).toBe('VALIDATION')
    expect(body.error.fields?.id).toEqual(['ID turnamen tidak valid.'])
  })
})

describe('unsafe request guard', () => {
  it('rejects a create without the CSRF token', async () => {
    const response = await call('POST', TOURNAMENTS_API_PATH, { body: { nama: 'Baru' } })
    expect(response.status).toBe(403)
    const body = await json(response, apiErrorSchema)
    expect(body.error.code).toBe('FORBIDDEN')
  })

  it('rejects a cross-origin unsafe request even with a valid token', async () => {
    const session = await openSession()
    const response = await call('POST', TOURNAMENTS_API_PATH, {
      body: { nama: 'Baru' },
      token: session.token,
      cookie: session.cookie,
      origin: 'http://evil.example',
    })
    expect(response.status).toBe(403)
    expect((await json(response, apiErrorSchema)).error.message).toBe(
      'Cross-origin request rejected',
    )
  })
})

describe('POST /api/tournaments', () => {
  it('creates a row, stores blank text as NULL and returns 201 with the detail', async () => {
    const session = await openSession()
    const response = await call('POST', TOURNAMENTS_API_PATH, {
      body: { nama: '  Kejuaraan Uji  ', tempat: '  ', waktu: null },
      token: session.token,
      cookie: session.cookie,
    })
    expect(response.status).toBe(201)
    const body = await json(response, tournamentDetailResponseSchema)
    expect(body.data.tournament).toMatchObject({
      id: 11,
      nama: 'Kejuaraan Uji',
      tempat: null,
      waktu: null,
      is_active: 0,
    })

    const row = imported.handle.client
      .query<{ nama: string; tempat: string | null }, []>('SELECT nama, tempat FROM tournament WHERE id = 11')
      .get()
    expect(row).toEqual({ nama: 'Kejuaraan Uji', tempat: null })
  })

  it('answers 422 with the offending field and keeps the row count unchanged', async () => {
    const session = await openSession()
    const response = await call('POST', TOURNAMENTS_API_PATH, {
      body: { nama: '', tempat: 'Jakarta' },
      token: session.token,
      cookie: session.cookie,
    })
    expect(response.status).toBe(422)
    const body = await json(response, apiErrorSchema)
    expect(body.error.code).toBe('VALIDATION')
    expect(body.error.fields?.nama?.[0]).toContain('wajib diisi')

    const count = imported.handle.client
      .query<{ n: number }, []>('SELECT count(*) AS n FROM tournament')
      .get()
    expect(count?.n).toBe(3)
  })

  it('rejects an unknown field (strict body contract)', async () => {
    const session = await openSession()
    const response = await call('POST', TOURNAMENTS_API_PATH, {
      body: { nama: 'Uji', is_active: 1 },
      token: session.token,
      cookie: session.cookie,
    })
    expect(response.status).toBe(422)
  })
})

describe('PATCH /api/tournaments/:id', () => {
  it('updates only the supplied text fields and leaves the logos alone', async () => {
    const session = await openSession()
    const before = imported.handle.client
      .query<{ logo_1: string | null }, []>('SELECT logo_1 FROM tournament WHERE id = 5')
      .get()

    const response = await call('PATCH', tournamentApiPath(5), {
      body: { tempat: 'Bandung', waktu: '' },
      token: session.token,
      cookie: session.cookie,
    })
    expect(response.status).toBe(200)
    const body = await json(response, tournamentDetailResponseSchema)
    expect(body.data.tournament.tempat).toBe('Bandung')
    expect(body.data.tournament.waktu).toBeNull()
    expect(body.data.tournament.logo_1).toBe(before?.logo_1 ?? null)
    expect(body.data.tournament.nama).toBe('Piala Contoh')
  })

  it('answers 404 for a missing row', async () => {
    const session = await openSession()
    const response = await call('PATCH', tournamentApiPath(9999), {
      body: { nama: 'X' },
      token: session.token,
      cookie: session.cookie,
    })
    expect(response.status).toBe(404)
  })
})

describe('PATCH /api/tournaments/:id — logo keep/replace/remove', () => {
  async function multipart(id: number, form: FormData): Promise<Response> {
    const auth = await openSession()
    return api.fetch(
      new Request(`${ORIGIN}${tournamentApiPath(id)}`, {
        method: 'PATCH',
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.token, accept: 'application/json' },
        body: form,
      }),
    )
  }

  it('keeps the current logo when no logo intent is sent', async () => {
    const before = imported.handle.client
      .query<{ logo_1: string | null; logo_2: string | null }, []>(
        'SELECT logo_1, logo_2 FROM tournament WHERE id = 5',
      )
      .get()
    const form = new FormData()
    form.set('nama', 'Piala Contoh')
    form.set('tempat', 'Jakarta')

    const response = await multipart(5, form)
    expect(response.status).toBe(200)
    const body = await json(response, tournamentDetailResponseSchema)
    expect(body.data.tournament.logo_1).toBe(before?.logo_1 ?? null)
    expect(body.data.tournament.logo_2).toBe(before?.logo_2 ?? null)
  })

  it('replaces a logo, writes the file inside the uploads directory and ignores a traversal name', async () => {
    const form = new FormData()
    form.set('nama', 'Piala Contoh')
    form.set(
      'logo_1',
      new File([new Uint8Array([137, 80, 78, 71])], '../../evil.png', { type: 'image/png' }),
    )

    const response = await multipart(5, form)
    expect(response.status).toBe(200)
    const body = await json(response, tournamentDetailResponseSchema)
    const logo = body.data.tournament.logo_1
    expect(logo).toMatch(/^\/uploads\/[A-Za-z0-9]{12}-evil\.png$/)

    const stored = logo!.replace('/uploads/', '')
    expect(existsSync(join(uploadsDir, stored))).toBe(true)
    expect(existsSync(join(uploadsDir, '..', '..', 'evil.png'))).toBe(false)
    expect(readdirSync(uploadsDir)).toHaveLength(1)
  })

  it('removes a logo explicitly', async () => {
    const form = new FormData()
    form.set('remove_logo_1', '1')

    const response = await multipart(5, form)
    expect(response.status).toBe(200)
    const body = await json(response, tournamentDetailResponseSchema)
    expect(body.data.tournament.logo_1).toBeNull()
  })

  it('rejects a non-image file with a field error and leaves the row unchanged', async () => {
    const before = imported.handle.client
      .query<{ logo_1: string | null }, []>('SELECT logo_1 FROM tournament WHERE id = 5')
      .get()
    const form = new FormData()
    form.set('logo_1', new File(['not an image'], 'notes.txt', { type: 'text/plain' }))

    const response = await multipart(5, form)
    expect(response.status).toBe(422)
    const body = await json(response, apiErrorSchema)
    expect(body.error.code).toBe('VALIDATION')
    expect(body.error.fields?.logo_1?.[0]).toContain('gambar')

    const after = imported.handle.client
      .query<{ logo_1: string | null }, []>('SELECT logo_1 FROM tournament WHERE id = 5')
      .get()
    expect(after?.logo_1).toBe(before?.logo_1 ?? null)
    expect(readdirSync(uploadsDir)).toHaveLength(0)
  })

  it('rejects a file over the 10 MB limit before writing it', async () => {
    const form = new FormData()
    form.set(
      'logo_1',
      new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' }),
    )

    const response = await multipart(5, form)
    expect(response.status).toBe(422)
    const body = await json(response, apiErrorSchema)
    expect(body.error.fields?.logo_1?.[0]).toContain('10 MB')
    expect(readdirSync(uploadsDir)).toHaveLength(0)
  })

  it('rejects replace+remove for the same slot', async () => {
    const form = new FormData()
    form.set('logo_1', new File([new Uint8Array([1])], 'a.png', { type: 'image/png' }))
    form.set('remove_logo_1', '1')

    const response = await multipart(5, form)
    expect(response.status).toBe(422)
    expect((await json(response, apiErrorSchema)).error.fields?.logo_1?.[0]).toContain(
      'bukan keduanya',
    )
  })

  it('answers 404 before writing a file for a missing tournament', async () => {
    const form = new FormData()
    form.set('logo_1', new File([new Uint8Array([1])], 'a.png', { type: 'image/png' }))
    const response = await multipart(9999, form)
    expect(response.status).toBe(404)
    expect(readdirSync(uploadsDir)).toHaveLength(0)
  })
})

describe('POST /api/tournaments/:id/activate', () => {
  it('moves the single active flag in one transaction', async () => {
    const session = await openSession()
    const response = await call('POST', `${tournamentApiPath(6)}/activate`, {
      token: session.token,
      cookie: session.cookie,
    })
    expect(response.status).toBe(200)
    await json(response, tournamentCommandResponseSchema)

    const active = imported.handle.client
      .query<{ id: number }, []>('SELECT id FROM tournament WHERE is_active = 1')
      .all()
    expect(active).toEqual([{ id: 6 }])
  })

  it('answers 404 for a missing row', async () => {
    const session = await openSession()
    const response = await call('POST', `${tournamentApiPath(9999)}/activate`, {
      token: session.token,
      cookie: session.cookie,
    })
    expect(response.status).toBe(404)
  })
})

describe('POST /api/tournaments/:id/seed', () => {
  it('inserts the DTO seed data and reports success', async () => {
    const session = await openSession()
    const before = imported.handle.client
      .query<{ n: number }, []>('SELECT count(*) AS n FROM kontingen WHERE tournament_id = 6')
      .get()?.n
    const response = await call('POST', `${tournamentApiPath(6)}/seed`, {
      token: session.token,
      cookie: session.cookie,
    })
    expect(response.status).toBe(200)
    await json(response, tournamentCommandResponseSchema)
    const after = imported.handle.client
      .query<{ n: number }, []>('SELECT count(*) AS n FROM kontingen WHERE tournament_id = 6')
      .get()?.n
    expect(after ?? 0).toBeGreaterThan(before ?? 0)
  })
})

describe('POST /api/tournaments/:id/clear-data and DELETE', () => {
  it('clearing removes children but keeps the tournament row', async () => {
    const session = await openSession()
    const response = await call('POST', `${tournamentApiPath(5)}/clear-data`, {
      token: session.token,
      cookie: session.cookie,
    })
    expect(response.status).toBe(200)
    await json(response, tournamentCommandResponseSchema)

    expect(
      imported.handle.client
        .query<{ n: number }, []>('SELECT count(*) AS n FROM pertandingan WHERE tournament_id = 5')
        .get()?.n,
    ).toBe(0)
    expect(
      imported.handle.client
        .query<{ n: number }, []>('SELECT count(*) AS n FROM tournament WHERE id = 5')
        .get()?.n,
    ).toBe(1)
  })

  it('protects the active tournament and permits deletion after switching', async () => {
    const session = await openSession()
    const auth = { token: session.token, cookie: session.cookie }
    expect((await call('DELETE', tournamentApiPath(5), auth)).status).toBe(409)
    expect((await call('POST', tournamentApiPath(6) + '/activate', auth)).status).toBe(200)
    const response = await call('DELETE', tournamentApiPath(5), {
      token: session.token,
      cookie: session.cookie,
    })
    expect(response.status).toBe(200)
    await json(response, tournamentCommandResponseSchema)

    expect(
      imported.handle.client
        .query<{ n: number }, []>('SELECT count(*) AS n FROM tournament WHERE id = 5')
        .get()?.n,
    ).toBe(0)
  })

  it('answers 404 for a missing tournament', async () => {
    const session = await openSession()
    const response = await call('DELETE', tournamentApiPath(9999), {
      token: session.token,
      cookie: session.cookie,
    })
    expect(response.status).toBe(404)
  })
})

describe('API boundary diagnostics', () => {
  it('answers JSON 404 for an unknown /api path', async () => {
    const response = await call('GET', '/api/does-not-exist')
    expect(response.status).toBe(404)
    const body = await json(response, apiErrorSchema)
    expect(body.error.code).toBe('NOT_FOUND')
  })

  it('answers JSON 405 with an Allow header for a wrong method', async () => {
    const response = await call('PUT', tournamentApiPath(5))
    expect(response.status).toBe(405)
    expect(response.headers.get('allow')).toBe('GET, HEAD, PATCH, DELETE')
    const body = await json(response, apiErrorSchema)
    expect(body.error.code).toBe('METHOD_NOT_ALLOWED')
  })

  it('keeps unknown /api/v2 paths JSON through the legacy fallback', async () => {
    const response = await call('GET', '/api/v2/no-such-screen')
    expect(response.status).toBe(404)
    expect((await json(response, apiErrorSchema)).error.code).toBe('NOT_FOUND')
  })
})
