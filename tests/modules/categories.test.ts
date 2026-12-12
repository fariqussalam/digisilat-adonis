/**
 * Typed categories API — reads, writes, ownership and dependent deletion.
 *
 * A disposable imported seed per test keeps the assertions independent and
 * never touches operator data. The module under test is the real `/api`
 * composition, so validation/CSRF/envelope behave exactly as in production.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { apiErrorSchema } from '../../shared/http'
import {
  KATEGORI_API_PATH,
  kategoriListResponseSchema,
  kategoriResourceResponseSchema,
  type KategoriResourceResponse,
} from '../../shared/kategori'
import { createApiModule } from '../../src/modules/api'
import { importSeedIntoTemp, type TempImport } from '../db/helpers'

const ORIGIN = 'http://127.0.0.1:3333'

let imported: TempImport
let api: ReturnType<typeof createApiModule>

beforeEach(() => {
  imported = importSeedIntoTemp()
  api = createApiModule({ database: () => imported.handle.db })
})

afterEach(() => {
  imported.close()
})

function request(method: string, path: string, options: { token?: string; cookie?: string; body?: unknown } = {}): Request {
  const headers = new Headers({ accept: 'application/json' })
  if (options.body !== undefined) headers.set('content-type', 'application/json')
  if (options.token) headers.set('x-csrf-token', options.token)
  if (options.cookie) headers.set('cookie', options.cookie)
  if (method !== 'GET') {
    const active = imported.handle.client.query<{ id: number }, []>('SELECT id FROM tournament WHERE is_active = 1').get()
    headers.set('x-tournament-id', String(active?.id ?? 5))
  }
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
}

async function call(method: string, path: string, options: { token?: string; cookie?: string; body?: unknown } = {}) {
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

describe('GET /api/categories', () => {
  it('returns the active tournament, KONTINGEN/KELAS groups and seni rows', async () => {
    const response = await call('GET', KATEGORI_API_PATH)
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      data: { tournament: { id: number } | null; typeList: Array<{ type: string; list: unknown[] }>; kategoriSeniList: unknown[] }
    }
    expect(body.data.tournament?.id).toBe(5)
    expect(body.data.typeList.map((group) => group.type)).toEqual(['KONTINGEN', 'KELAS', 'JABATAN'])
    expect(body.data.typeList[1]!.list.length).toBeGreaterThan(0)
    expect(body.data.kategoriSeniList.length).toBeGreaterThan(0)
    expect(Object.keys(body.data).sort()).toEqual(['kategoriSeniList', 'tournament', 'typeList'])
  })

  it('returns the empty setup payload when no tournament is active', async () => {
    imported.handle.client.exec('UPDATE tournament SET is_active = 0')
    const response = await call('GET', KATEGORI_API_PATH)
    expect(response.status).toBe(200)
    const body = (await response.json()) as { data: { tournament: unknown; typeList: unknown[]; kategoriSeniList: unknown[] } }
    expect(body.data).toEqual({ tournament: null, typeList: [], kategoriSeniList: [] })
  })
})

describe('POST /api/categories', () => {
  it('creates a KONTINGEN in the active tournament', async () => {
    const response = await write('POST', KATEGORI_API_PATH, { type: 'KONTINGEN', nama: '  Papua Uji  ' })
    expect(response.status).toBe(201)
    const body = (await response.json()) as KategoriResourceResponse
    expect(body.data.kategori).toMatchObject({ type: 'KONTINGEN', nama: 'Papua Uji', jenis: null })

    const row = imported.handle.client
      .query<{ tournament_id: number; nama: string }, [number]>(
        'SELECT tournament_id, nama FROM kontingen WHERE id = ?',
      )
      .get(body.data.kategori.id)
    expect(row).toEqual({ tournament_id: 5, nama: 'Papua Uji' })
  })

  it('creates a SENI category with its jenis', async () => {
    const response = await write('POST', KATEGORI_API_PATH, {
      type: 'SENI',
      nama: 'Ganda Campuran Uji',
      jenis: 'GANDA',
    })
    expect(response.status).toBe(201)
    const body = (await response.json()) as KategoriResourceResponse
    expect(body.data.kategori).toMatchObject({ type: 'SENI', nama: 'Ganda Campuran Uji', jenis: 'GANDA' })
  })

  it('rejects SENI without jenis and non-SENI with jenis', async () => {
    const missing = await write('POST', KATEGORI_API_PATH, { type: 'SENI', nama: 'Regu' })
    expect(missing.status).toBe(422)
    expect(((await missing.json()) as { error: { fields?: Record<string, string[]> } }).error.fields?.jenis?.[0]).toContain('wajib')

    const extra = await write('POST', KATEGORI_API_PATH, { type: 'KELAS', nama: 'X', jenis: 'REGU' })
    expect(extra.status).toBe(422)
  })

  it('answers 409 for a duplicate name in the same tournament', async () => {
    const response = await write('POST', KATEGORI_API_PATH, {
      type: 'KELAS',
      nama: 'kelas 3',
    })
    expect(response.status).toBe(409)
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe('CONFLICT')
  })

  it('requires a non-empty name', async () => {
    const response = await write('POST', KATEGORI_API_PATH, { type: 'KELAS', nama: '   ' })
    expect(response.status).toBe(422)
    expect(((await response.json()) as { error: { fields?: Record<string, string[]> } }).error.fields?.nama?.[0]).toContain('wajib')
  })

  it('answers 409 when no tournament is active', async () => {
    imported.handle.client.exec('UPDATE tournament SET is_active = 0')
    const response = await write('POST', KATEGORI_API_PATH, { type: 'KELAS', nama: 'Tanpa Turnamen' })
    expect(response.status).toBe(409)
    const body = (await response.json()) as { error: { code: string } }
    expect(body.error.code).toBe('CONFLICT')
  })
})

describe('GET/PATCH/DELETE /api/categories/:type/:id', () => {
  it('reads one row including jenis for SENI', async () => {
    const seniId = imported.handle.client
      .query<{ id: number }, []>('SELECT id FROM kategori_seni WHERE tournament_id = 5 LIMIT 1')
      .get()!.id
    const response = await call('GET', `${KATEGORI_API_PATH}/SENI/${seniId}`)
    expect(response.status).toBe(200)
    const body = (await response.json()) as KategoriResourceResponse
    expect(body.data.kategori.id).toBe(seniId)
    expect(body.data.kategori.jenis).not.toBeNull()
  })

  it('renames a KELAS and a SENI row (jenis included)', async () => {
    const kelas = await write('PATCH', `${KATEGORI_API_PATH}/KELAS/3`, { type: 'KELAS', nama: 'A Putra Baru' })
    expect(kelas.status).toBe(200)
    expect(((await kelas.json()) as KategoriResourceResponse).data.kategori.nama).toBe('A Putra Baru')

    const seniId = imported.handle.client
      .query<{ id: number }, []>('SELECT id FROM kategori_seni WHERE tournament_id = 5 LIMIT 1')
      .get()!.id
    const seni = await write('PATCH', `${KATEGORI_API_PATH}/SENI/${seniId}`, {
      type: 'SENI',
      nama: 'Tunggal Baru',
      jenis: 'TUNGGAL',
    })
    expect(seni.status).toBe(200)
    const seniBody = (await seni.json()) as KategoriResourceResponse
    expect(seniBody.data.kategori).toMatchObject({ nama: 'Tunggal Baru', jenis: 'TUNGGAL' })
  })

  it('answers 404 for a row owned by another tournament', async () => {
    imported.handle.client.exec("INSERT INTO kontingen(id,nama,tournament_id) VALUES(100,'Tim Kedua',6)")
    const response = await write('PATCH', `${KATEGORI_API_PATH}/KONTINGEN/100`, {
      type: 'KONTINGEN',
      nama: 'Tidak Boleh',
    })
    expect(response.status).toBe(404)

    const deleted = await write('DELETE', `${KATEGORI_API_PATH}/KONTINGEN/100`)
    expect(deleted.status).toBe(404)
    expect(
      imported.handle.client
        .query<{ nama: string }, []>('SELECT nama FROM kontingen WHERE id = 100')
        .get()?.nama,
    ).toBe('Tim Kedua')
  })

  it('answers 404 for missing rows and 422 for an unknown type', async () => {
    const missing = await write('DELETE', `${KATEGORI_API_PATH}/KELAS/99999`)
    expect(missing.status).toBe(404)

    const unknown = await write('PATCH', `${KATEGORI_API_PATH}/WARNA/1`, { type: 'KELAS', nama: 'X' })
    expect(unknown.status).toBe(422)
    expect((await call('GET', `${KATEGORI_API_PATH}/WARNA/1`)).status).toBe(422)
  })

  it('refuses to delete a category that participants still reference (no silent cascade)', async () => {
    const before = imported.handle.client
      .query<{ n: number }, []>('SELECT count(*) AS n FROM pesilat WHERE kelas_id = 3')
      .get()!.n
    expect(before).toBeGreaterThan(0)

    const response = await write('DELETE', `${KATEGORI_API_PATH}/KELAS/3`)
    expect(response.status).toBe(409)
    const body = (await response.json()) as { error: { code: string; message: string } }
    expect(body.error.code).toBe('CONFLICT')
    expect(body.error.message).toContain('peserta')

    // The class, its participants and its matches all survive.
    expect(
      imported.handle.client
        .query<{ n: number }, []>('SELECT count(*) AS n FROM kelas WHERE id = 3')
        .get()?.n,
    ).toBe(1)
    expect(
      imported.handle.client
        .query<{ n: number }, []>('SELECT count(*) AS n FROM pesilat WHERE kelas_id = 3')
        .get()?.n,
    ).toBe(before)
    expect(
      imported.handle.client
        .query<{ n: number }, []>('SELECT count(*) AS n FROM pertandingan WHERE kelas_id = 3')
        .get()?.n ?? 0,
    ).toBeGreaterThan(0)
  })

  it('deletes an unused category successfully', async () => {
    const created = await write('POST', KATEGORI_API_PATH, { type: 'KELAS', nama: 'Kelas Kosong' })
    const id = ((await created.json()) as KategoriResourceResponse).data.kategori.id
    const response = await write('DELETE', `${KATEGORI_API_PATH}/KELAS/${id}`)
    expect(response.status).toBe(200)
    expect(
      imported.handle.client
        .query<{ n: number }, [number]>('SELECT count(*) AS n FROM kelas WHERE id = ?')
        .get(id)?.n,
    ).toBe(0)
  })

  it('uses the shared error envelope for a missing row', async () => {
    const response = await call('GET', `${KATEGORI_API_PATH}/KELAS/99999`)
    expect(response.status).toBe(404)
    expect(apiErrorSchema.parse(await response.json()).error.code).toBe('NOT_FOUND')
  })
})
