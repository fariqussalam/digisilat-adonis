/**
 * Typed participants API — list/read, single writes, ownership, bulk groups and
 * the no-active-tournament precondition.
 *
 * Every test imports the golden seed into a disposable file. The module is the
 * real `/api` composition, so CSRF/validation/envelope behave as in production.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { apiErrorSchema } from '../../shared/http'
import {
  PESERTA_API_PATH,
  pesertaApiCollection,
  pesertaApiGroups,
  pesertaApiItem,
  pesertaApiOptions,
  type PesertaGroupResultResponse,
  type PesertaResourceResponse,
} from '../../shared/peserta'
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

function setActive(id: number | null): void {
  imported.handle.client.exec('UPDATE tournament SET is_active = 0')
  if (id !== null) imported.handle.client.exec(`UPDATE tournament SET is_active = 1 WHERE id = ${id}`)
}

describe('GET /api/participants/:type', () => {
  it('returns the three list payloads with the active tournament', async () => {
    imported.handle.client.exec("INSERT INTO officials(id,nama,tournament_id) VALUES(4,'Pelatih Contoh',5)")
    const tanding = await call('GET', pesertaApiCollection('tanding'))
    expect(tanding.status).toBe(200)
    const tandingBody = (await tanding.json()) as {
      data: { tournament: { id: number }; pesilatList: Array<{ nama: string }> }
    }
    expect(tandingBody.data.tournament.id).toBe(5)
    expect(tandingBody.data.pesilatList.map((row) => row.nama)).toContain('Atlet 6')

    const seni = (await (await call('GET', pesertaApiCollection('seni'))).json()) as {
      data: { pesilatList: unknown[] }
    }
    expect(seni.data.pesilatList.length).toBeGreaterThan(0)

    const official = (await (await call('GET', pesertaApiCollection('official'))).json()) as {
      data: { officialList: unknown[] }
    }
    expect(official.data.officialList.length).toBeGreaterThan(0)
  })

  it('returns empty lists and a null tournament when none is active', async () => {
    setActive(null)
    const response = await call('GET', pesertaApiCollection('tanding'))
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      data: { tournament: unknown; pesilatList: unknown[] }
    }
    expect(body.data).toEqual({ tournament: null, pesilatList: [] })
  })

  it('answers 422 for an unknown type', async () => {
    const response = await call('GET', `${PESERTA_API_PATH}/warna`)
    expect(response.status).toBe(422)
    expect((await response.json()) as { error: { code: string } }).toMatchObject({
      error: { code: 'VALIDATION' },
    })
  })
})

describe('form payloads', () => {
  it('serves create options with pesilat null', async () => {
    const response = await call('GET', pesertaApiOptions('tanding'))
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      data: { pesilat: unknown; kelasList: unknown[]; kontingenList: unknown[] }
    }
    expect(body.data.pesilat).toBeNull()
    expect(body.data.kelasList.length).toBeGreaterThan(0)
    expect(body.data.kontingenList.length).toBeGreaterThan(0)
  })

  it('serves the edit row and 404s for a missing participant', async () => {
    const response = await call('GET', pesertaApiItem('tanding', 6))
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      data: { pesilat: { id: number; kelas_id: number; kontingen_id: number } }
    }
    expect(body.data.pesilat).toMatchObject({ id: 6, kelas_id: 3, kontingen_id: 6 })

    expect((await call('GET', pesertaApiItem('tanding', 99999))).status).toBe(404)
  })
})

describe('POST/PATCH/DELETE individual participants', () => {
  it('creates a tanding participant in the active tournament', async () => {
    const response = await write('POST', pesertaApiCollection('tanding'), {
      nama: 'Pesilat API',
      kontingen_id: 7,
      kelas_id: 3,
    })
    expect(response.status).toBe(201)
    const body = (await response.json()) as PesertaResourceResponse
    expect(body.data.peserta).toMatchObject({
      type: 'tanding',
      nama: 'Pesilat API',
      kontingen_id: 7,
      kelas_id: 3,
      jabatan_id: null,
    })
    expect(
      imported.handle.client
        .query<{ tournament_id: number }, [number]>('SELECT tournament_id FROM pesilat WHERE id = ?')
        .get(body.data.peserta.id),
    ).toEqual({ tournament_id: 5 })
  })

  it('requires kelas and kontingen for tanding with field errors', async () => {
    const noKelas = await write('POST', pesertaApiCollection('tanding'), {
      nama: 'Tanpa Kelas',
      kontingen_id: 7,
    })
    expect(noKelas.status).toBe(422)
    expect(
      ((await noKelas.json()) as { error: { fields?: Record<string, string[]> } }).error.fields
        ?.kelas_id?.[0],
    ).toContain('wajib')

    const noKontingen = await write('POST', pesertaApiCollection('tanding'), {
      nama: 'Tanpa Kontingen',
      kelas_id: 3,
    })
    expect(noKontingen.status).toBe(422)
    expect(
      ((await noKontingen.json()) as { error: { fields?: Record<string, string[]> } }).error.fields
        ?.kontingen_id?.[0],
    ).toContain('wajib')
  })

  it('rejects a kelas from another tournament', async () => {
    // Kelas 1 was dropped by the importer; use a class from tournament 6 if any,
    // otherwise a nonexistent id proves the ownership/validity branch.
    const foreign = imported.handle.client
      .query<{ id: number }, []>('SELECT id FROM kelas WHERE tournament_id = 6 LIMIT 1')
      .get()
    const kelasId = foreign?.id ?? 99999

    const response = await write('POST', pesertaApiCollection('tanding'), {
      nama: 'Kelas Asing',
      kontingen_id: 7,
      kelas_id: kelasId,
    })
    expect(response.status).toBe(422)
    expect(
      ((await response.json()) as { error: { fields?: Record<string, string[]> } }).error.fields
        ?.kelas_id?.[0],
    ).toContain('turnamen aktif')
  })

  it('creates an official without kontingen/jabatan (nullable columns)', async () => {
    const response = await write('POST', pesertaApiCollection('official'), {
      nama: 'Official Lepas',
    })
    expect(response.status).toBe(201)
    const body = (await response.json()) as PesertaResourceResponse
    expect(body.data.peserta).toMatchObject({
      type: 'official',
      kontingen_id: null,
      jabatan_id: null,
    })
  })

  it('updates a participant and rejects an id from another tournament', async () => {
    const updated = await write('PATCH', pesertaApiItem('tanding', 6), {
      nama: 'Akbar Diubah',
      kontingen_id: 12,
      kelas_id: 3,
    })
    expect(updated.status).toBe(200)
    expect(((await updated.json()) as PesertaResourceResponse).data.peserta.nama).toBe('Akbar Diubah')

    // Create a participant while tournament 6 is active, then switch back.
    setActive(6)
    const created = await write('POST', pesertaApiCollection('tanding'), {
      nama: 'Peserta Turnamen 6',
      kontingen_id: 7,
      kelas_id: 3,
    })
    // Kelas 3 belongs to tournament 5, so creation is rejected before the test
    // can proceed; that is the ownership rule. Create with no relation instead
    // is rejected too, so use an official (nullable relations) for the foreign id.
    expect(created.status).toBe(422)

    const foreignOfficial = await write('POST', pesertaApiCollection('official'), {
      nama: 'Official Turnamen 6',
    })
    expect(foreignOfficial.status).toBe(201)
    const foreignId = ((await foreignOfficial.json()) as PesertaResourceResponse).data.peserta.id
    setActive(5)

    const denied = await write('PATCH', pesertaApiItem('official', foreignId), {
      nama: 'Tidak Boleh',
    })
    expect(denied.status).toBe(404)
    const deniedDelete = await write('DELETE', pesertaApiItem('official', foreignId))
    expect(deniedDelete.status).toBe(404)
  })

  it('keeps omitted relations on PATCH (official kontingen/jabatan)', async () => {
    imported.handle.client.exec("INSERT INTO officials(id,nama,kontingen_id,jabatan_id,tournament_id) VALUES(4,'Pelatih Contoh',12,1,5)")
    const response = await write('PATCH', pesertaApiItem('official', 4), {
      nama: 'Official Diubah',
    })
    expect(response.status).toBe(200)
    const body = (await response.json()) as PesertaResourceResponse
    expect(body.data.peserta).toMatchObject({
      nama: 'Official Diubah',
      kontingen_id: 12,
      jabatan_id: 1,
    })
  })

  it('deletes an undrawn participant and 404s afterwards', async () => {
    const created = await write('POST', pesertaApiCollection('tanding'), {
      nama: 'Peserta Hapus',
      kontingen_id: 7,
      kelas_id: 3,
    })
    const id = ((await created.json()) as PesertaResourceResponse).data.peserta.id

    const response = await write('DELETE', pesertaApiItem('tanding', id))
    expect(response.status).toBe(200)
    expect(
      imported.handle.client
        .query<{ n: number }, [number]>('SELECT count(*) AS n FROM pesilat WHERE id = ?')
        .get(id)?.n,
    ).toBe(0)
    expect((await write('DELETE', pesertaApiItem('tanding', id))).status).toBe(404)
  })

  it('refuses to delete a participant that is already in the draw', async () => {
    const before = imported.handle.client
      .query<{ n: number }, []>('SELECT count(*) AS n FROM peserta_undian WHERE pesilat_id = 6')
      .get()!.n
    expect(before).toBeGreaterThan(0)

    const response = await write('DELETE', pesertaApiItem('tanding', 6))
    expect(response.status).toBe(409)
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe('CONFLICT')
    expect(
      imported.handle.client
        .query<{ n: number }, []>('SELECT count(*) AS n FROM peserta_undian WHERE pesilat_id = 6')
        .get()?.n,
    ).toBe(before)
    expect(
      imported.handle.client
        .query<{ n: number }, []>('SELECT count(*) AS n FROM pesilat WHERE id = 6')
        .get()?.n,
    ).toBe(1)
  })

  it('answers 409 for writes when no tournament is active', async () => {
    setActive(null)
    const response = await write('POST', pesertaApiCollection('tanding'), {
      nama: 'Tanpa Turnamen',
      kontingen_id: 7,
      kelas_id: 3,
    })
    expect(response.status).toBe(409)
    expect((await response.json()) as { error: { code: string } }).toMatchObject({
      error: { code: 'CONFLICT' },
    })
  })
})

describe('POST /api/participants/groups/:type', () => {
  it('inserts every member in row order for one kontingen', async () => {
    const response = await write('POST', pesertaApiGroups('tanding'), {
      kontingen_id: 7,
      members: [
        { nama: 'Massal Satu', kelas_id: 3 },
        { nama: 'Massal Dua', kelas_id: 5 },
      ],
    })
    expect(response.status).toBe(201)
    const body = (await response.json()) as PesertaGroupResultResponse
    expect(body.data.inserted).toBe(2)
    expect(body.data.participants.map((row) => row.nama)).toEqual(['Massal Satu', 'Massal Dua'])

    const rows = imported.handle.client
      .query<{ nama: string; kelas_id: number; kontingen_id: number }, [string]>(
        'SELECT nama, kelas_id, kontingen_id FROM pesilat WHERE nama LIKE ? ORDER BY id',
      )
      .all('Massal%')
    expect(rows).toEqual([
      { nama: 'Massal Satu', kelas_id: 3, kontingen_id: 7 },
      { nama: 'Massal Dua', kelas_id: 5, kontingen_id: 7 },
    ])
  })

  it('returns the failing member index and inserts nothing', async () => {
    const response = await write('POST', pesertaApiGroups('tanding'), {
      kontingen_id: 7,
      members: [
        { nama: 'Valid Satu', kelas_id: 3 },
        { nama: 'Tanpa Kelas' },
        { nama: 'Valid Tiga', kelas_id: 5 },
      ],
    })
    expect(response.status).toBe(422)
    const body = (await response.json()) as { error: { fields?: Record<string, string[]> } }
    expect(body.error.fields?.['members/1/kelas_id']?.[0]).toContain('Wajib')

    expect(
      imported.handle.client
        .query<{ n: number }, [string]>('SELECT count(*) AS n FROM pesilat WHERE nama LIKE ?')
        .get('Valid %')?.n,
    ).toBe(0)
    expect(
      imported.handle.client
        .query<{ n: number }, [string]>('SELECT count(*) AS n FROM pesilat WHERE nama = ?')
        .get('Tanpa Kelas')?.n,
    ).toBe(0)
  })

  it('creates seni group members with kategori_seni_id', async () => {
    const response = await write('POST', pesertaApiGroups('seni'), {
      kontingen_id: 12,
      members: [
        { nama: 'Seni Massal Satu', kategori_seni_id: 4 },
        { nama: 'Seni Massal Dua', kategori_seni_id: 5 },
      ],
    })
    expect(response.status).toBe(201)
    const body = (await response.json()) as PesertaGroupResultResponse
    expect(body.data.inserted).toBe(2)
    const rows = imported.handle.client
      .query<{ kategori_seni_id: number }, [string]>(
        'SELECT kategori_seni_id FROM pesilat_seni WHERE nama LIKE ? ORDER BY id',
      )
      .all('Seni Massal%')
    expect(rows).toEqual([{ kategori_seni_id: 4 }, { kategori_seni_id: 5 }])
  })

  it('rejects an empty member list and a foreign kontingen', async () => {
    const empty = await write('POST', pesertaApiGroups('tanding'), {
      kontingen_id: 7,
      members: [],
    })
    expect(empty.status).toBe(422)

    imported.handle.client.exec("INSERT INTO kontingen(id,nama,tournament_id) VALUES(100,'Tim Kedua',6)")
    const foreign = await write('POST', pesertaApiGroups('tanding'), {
      kontingen_id: 100,
      members: [{ nama: 'Asing', kelas_id: 3 }],
    })
    expect(foreign.status).toBe(422)
    expect(
      ((await foreign.json()) as { error: { fields?: Record<string, string[]> } }).error.fields
        ?.kontingen_id?.[0],
    ).toContain('turnamen aktif')
  })
})

describe('boundary', () => {
  it('uses the shared error envelope for a missing row and unknown route', async () => {
    const missing = await call('GET', pesertaApiItem('seni', 99999))
    expect(missing.status).toBe(404)
    expect(apiErrorSchema.parse(await missing.json()).error.code).toBe('NOT_FOUND')

    const unknown = await call('GET', '/api/participants/tanding/6/extra')
    expect(unknown.status).toBe(404)
    expect(apiErrorSchema.parse(await unknown.json()).error.code).toBe('NOT_FOUND')
  })
})
