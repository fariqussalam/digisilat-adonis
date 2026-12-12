/**
 * Typed schedule API — generation idempotency, settings, match PATCH merge,
 * ownership and resets. Disposable seed import per test.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { apiErrorSchema } from '../../shared/http'
import {
  SCHEDULE_API_PATH,
  scheduleCommandResponseSchema,
  scheduleGenerateResponseSchema,
} from '../../shared/jadwal'
import { createApiModule } from '../../src/modules/api'
import { importSeedIntoTemp, type TempImport } from '../db/helpers'

const ORIGIN = 'http://127.0.0.1:3333'
const SCHEDULE = SCHEDULE_API_PATH

let imported: TempImport
let api: ReturnType<typeof createApiModule>

beforeEach(() => {
  imported = importSeedIntoTemp()
  api = createApiModule({ database: () => imported.handle.db })
})

afterEach(() => {
  imported.close()
})

interface Options {
  token?: string
  cookie?: string
  body?: unknown
}

function request(method: string, path: string, options: Options = {}): Request {
  const headers = new Headers({ accept: 'application/json' })
  if (options.body !== undefined) headers.set('content-type', 'application/json')
  if (options.token) headers.set('x-csrf-token', options.token)
  if (options.cookie) headers.set('cookie', options.cookie)
  headers.set('x-tournament-id', '5')
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
}

async function call(method: string, path: string, options: Options = {}) {
  return api.fetch(request(method, path, options))
}

async function session(): Promise<{ token: string; cookie: string }> {
  const response = await call('GET', '/api/v2/csrf')
  const body = (await response.json()) as { data: { token: string } }
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .find((value) => value.startsWith('csrf-secret='))
  if (!cookie) throw new Error('missing csrf cookie')
  return { token: body.data.token, cookie }
}

async function write(method: string, path: string, body?: unknown): Promise<Response> {
  const auth = await session()
  return call(method, path, { body, token: auth.token, cookie: auth.cookie })
}

function one<T>(sql: string, ...params: (string | number)[]): T | null {
  return imported.handle.client.query<T, (string | number)[]>(sql).get(...params) as T | null
}

describe('tanding schedule', () => {
  it('refuses a reset after a result while keeping the result and assignment', async () => {
    imported.handle.client.exec("UPDATE pertandingan SET pemenang='MERAH', alasan_kemenangan='MENANG_ANGKA', nomor_gelanggang=1 WHERE id=13")
    const response = await write('POST', `${SCHEDULE}/tanding/reset`)
    expect(response.status).toBe(409)
    expect(one('SELECT pemenang, nomor_gelanggang FROM pertandingan WHERE id=13')).toEqual({ pemenang: 'MERAH', nomor_gelanggang: 1 })
  })

  it('generates once, reports already-generated on the second call', async () => {
    imported.handle.client.exec('DELETE FROM pertandingan WHERE tournament_id = 5')
    imported.handle.client.exec('UPDATE tournament SET jadwal_generated = 0 WHERE id = 5')

    const first = await write('POST', `${SCHEDULE}/tanding/generate`)
    expect(first.status).toBe(200)
    const body = scheduleGenerateResponseSchema.parse(await first.json())
    expect(body.data).toEqual({ generated: true, reason: null, matches: expect.any(Number) })
    expect(body.data.matches).toBeGreaterThan(0)
    expect(
      imported.handle.client
        .query<{ n: number }, []>('SELECT count(*) AS n FROM pertandingan WHERE tournament_id = 5')
        .get()?.n,
    ).toBe(body.data.matches)
    expect(one<{ jadwal_generated: number }>('SELECT jadwal_generated FROM tournament WHERE id = 5')).toEqual({
      jadwal_generated: 1,
    })

    const second = await write('POST', `${SCHEDULE}/tanding/generate`)
    const secondBody = scheduleGenerateResponseSchema.parse(await second.json())
    expect(secondBody.data).toEqual({ generated: false, reason: 'already-generated', matches: 0 })
  })

  it('updates the arena count and rejects a negative value', async () => {
    const ok = await write('PATCH', `${SCHEDULE}/tanding/settings`, { jumlah_gelanggang: 4 })
    expect(ok.status).toBe(200)
    scheduleCommandResponseSchema.parse(await ok.json())
    expect(one<{ jumlah_gelanggang: number }>('SELECT jumlah_gelanggang FROM tournament WHERE id = 5')).toEqual({
      jumlah_gelanggang: 4,
    })

    const bad = await write('PATCH', `${SCHEDULE}/tanding/settings`, { jumlah_gelanggang: -1 })
    expect(bad.status).toBe(422)
  })

  it('PATCHes a match, keeps omitted fields and rejects a foreign match', async () => {
    const updated = await write('PATCH', `${SCHEDULE}/tanding/matches/13`, {
      nomor_gelanggang: 3,
      nomor_partai: '42',
    })
    expect(updated.status).toBe(200)
    expect(
      one<{ nomor_gelanggang: number; nomor_partai: string }>(
        'SELECT nomor_gelanggang, nomor_partai FROM pertandingan WHERE id = 13',
      ),
    ).toEqual({ nomor_gelanggang: 3, nomor_partai: '42' })

    // Omitted nomor_partai keeps "42"; only the arena changes.
    const partial = await write('PATCH', `${SCHEDULE}/tanding/matches/13`, {
      nomor_gelanggang: 4,
    })
    expect(partial.status).toBe(200)
    expect(
      one<{ nomor_gelanggang: number; nomor_partai: string }>(
        'SELECT nomor_gelanggang, nomor_partai FROM pertandingan WHERE id = 13',
      ),
    ).toEqual({ nomor_gelanggang: 4, nomor_partai: '42' })

    // Stale optimistic edit: version was captured before the first write.
    const stale = await write('PATCH', `${SCHEDULE}/tanding/matches/13`, {
      nomor_gelanggang: 1,
      version: 0,
    })
    expect(stale.status).toBe(409)
    expect(
      one<{ nomor_gelanggang: number }>('SELECT nomor_gelanggang FROM pertandingan WHERE id = 13'),
    ).toEqual({ nomor_gelanggang: 4 })

    imported.handle.client.exec(
      "INSERT INTO pertandingan (tournament_id, kelas_id, ronde, jenis) VALUES (6, 3, 1, 'KUALIFIKASI')",
    )
    const foreignId = one<{ id: number }>('SELECT max(id) AS id FROM pertandingan')!.id
    const foreign = await write('PATCH', `${SCHEDULE}/tanding/matches/${foreignId}`, {
      nomor_gelanggang: 1,
    })
    expect(foreign.status).toBe(404)
  })

  it('resets arenas and match statuses', async () => {
    const response = await write('POST', `${SCHEDULE}/tanding/reset`)
    expect(response.status).toBe(200)
    expect(one<{ jumlah_gelanggang: number }>('SELECT jumlah_gelanggang FROM tournament WHERE id = 5')).toEqual({
      jumlah_gelanggang: 0,
    })
    expect(
      imported.handle.client
        .query<{ n: number }, []>(
          "SELECT count(*) AS n FROM pertandingan WHERE tournament_id = 5 AND (nomor_gelanggang IS NOT NULL OR status <> 'BELUM_DIMULAI')",
        )
        .get()?.n,
    ).toBe(0)
  })
})

describe('seni schedule', () => {
  it('generates once and reports already-generated', async () => {
    imported.handle.client.exec('UPDATE tournament SET jadwal_seni_generated = 0 WHERE id = 5')
    const first = await write('POST', `${SCHEDULE}/seni/generate`)
    expect(first.status).toBe(200)
    const body = scheduleGenerateResponseSchema.parse(await first.json())
    expect(body.data.generated).toBe(true)
    expect(body.data.reason).toBeNull()
    expect(one<{ jadwal_seni_generated: number }>('SELECT jadwal_seni_generated FROM tournament WHERE id = 5')).toEqual({
      jadwal_seni_generated: 1,
    })

    const second = await write('POST', `${SCHEDULE}/seni/generate`)
    expect(scheduleGenerateResponseSchema.parse(await second.json()).data.reason).toBe(
      'already-generated',
    )
  })

  it('updates the pool count', async () => {
    const response = await write('PATCH', `${SCHEDULE}/seni/settings`, { jumlah_pool: 3 })
    expect(response.status).toBe(200)
    expect(one<{ jumlah_pool: number }>('SELECT jumlah_pool FROM tournament WHERE id = 5')).toEqual({
      jumlah_pool: 3,
    })
    expect((await write('PATCH', `${SCHEDULE}/seni/settings`, { jumlah_pool: 0 })).status).toBe(422)
  })

  it('PATCHes pool/performer with merge semantics', async () => {
    const updated = await write('PATCH', `${SCHEDULE}/seni/matches/4`, {
      nomor_pool: 3,
      nomor_penampil: '7',
    })
    expect(updated.status).toBe(200)
    expect(
      one<{ nomor_pool: number; nomor_penampil: string }>(
        'SELECT nomor_pool, nomor_penampil FROM pertandingan_seni WHERE id = 4',
      ),
    ).toEqual({ nomor_pool: 3, nomor_penampil: '7' })

    const partial = await write('PATCH', `${SCHEDULE}/seni/matches/4`, { nomor_penampil: '8' })
    expect(partial.status).toBe(200)
    expect(
      one<{ nomor_pool: number; nomor_penampil: string }>(
        'SELECT nomor_pool, nomor_penampil FROM pertandingan_seni WHERE id = 4',
      ),
    ).toEqual({ nomor_pool: 3, nomor_penampil: '8' })

    const stale = await write('PATCH', `${SCHEDULE}/seni/matches/4`, {
      nomor_pool: 1,
      version: 0,
    })
    expect(stale.status).toBe(409)

    expect((await write('PATCH', `${SCHEDULE}/seni/matches/99999`, { nomor_pool: 1 })).status).toBe(
      404,
    )
  })

  it('resets pools and performer numbers', async () => {
    expect((await write('POST', `${SCHEDULE}/seni/reset-pool`)).status).toBe(200)
    expect(one<{ jumlah_pool: number }>('SELECT jumlah_pool FROM tournament WHERE id = 5')).toEqual({
      jumlah_pool: 0,
    })
    expect(
      imported.handle.client
        .query<{ n: number }, []>(
          'SELECT count(*) AS n FROM pertandingan_seni WHERE tournament_id = 5 AND nomor_pool IS NOT NULL',
        )
        .get()?.n,
    ).toBe(0)

    expect((await write('POST', `${SCHEDULE}/seni/reset-penampil`)).status).toBe(200)
    expect(
      imported.handle.client
        .query<{ n: number }, []>(
          'SELECT count(*) AS n FROM pertandingan_seni WHERE tournament_id = 5 AND nomor_penampil IS NOT NULL',
        )
        .get()?.n,
    ).toBe(0)
  })
})

describe('schedule boundary', () => {
  it('answers 409 for writes when no tournament is active', async () => {
    imported.handle.client.exec('UPDATE tournament SET is_active = 0')
    const response = await write('POST', `${SCHEDULE}/tanding/generate`)
    expect(response.status).toBe(409)
    expect(apiErrorSchema.parse(await response.json()).error.code).toBe('CONFLICT')
  })

  it('requires CSRF on unsafe requests', async () => {
    const response = await call('POST', `${SCHEDULE}/tanding/generate`)
    expect(response.status).toBe(403)
  })
})
