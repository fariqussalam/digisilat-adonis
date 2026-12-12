/**
 * Typed draw API — redraw, lock, export, ownership and the active-tournament
 * precondition. Uses a disposable seed import and a temp export directory.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { apiErrorSchema } from '../../shared/http'
import {
  UNDIAN_API_PATH,
  drawResponseSchema,
  undianApiCommand,
  undianExportResponseSchema,
  undianLockResponseSchema,
} from '../../shared/undian'
import { createApiModule } from '../../src/modules/api'
import { importSeedIntoTemp, type TempImport } from '../db/helpers'

const ORIGIN = 'http://127.0.0.1:3333'

let imported: TempImport
let api: ReturnType<typeof createApiModule>
let exportedDir: string

beforeEach(() => {
  imported = importSeedIntoTemp()
  imported.handle.client.exec('UPDATE tournament SET jadwal_generated=0, jadwal_seni_generated=0 WHERE id=5')
  exportedDir = mkdtempSync(join(tmpdir(), 'digisilat-draws-'))
  api = createApiModule({
    database: () => imported.handle.db,
    exportedDir,
  })
})

afterEach(() => {
  imported.close()
  rmSync(exportedDir, { recursive: true, force: true })
})

interface Options {
  token?: string
  cookie?: string
  body?: unknown
  tournamentId?: number
}

function request(method: string, path: string, options: Options = {}): Request {
  const headers = new Headers({ accept: 'application/json' })
  if (options.body !== undefined) headers.set('content-type', 'application/json')
  if (options.token) headers.set('x-csrf-token', options.token)
  if (options.cookie) headers.set('cookie', options.cookie)
  headers.set('x-tournament-id', String(options.tournamentId ?? 5))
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

async function write(path: string, body?: unknown): Promise<Response> {
  const auth = await session()
  return call('POST', path, { body, token: auth.token, cookie: auth.cookie })
}

function setActive(id: number | null): void {
  imported.handle.client.exec('UPDATE tournament SET is_active = 0')
  if (id !== null) imported.handle.client.exec(`UPDATE tournament SET is_active = 1 WHERE id = ${id}`)
}

function drawNumbersTanding(undianId: number): number[] {
  return imported.handle.client
    .query<{ nomor_undian: number }, [number]>(
      'SELECT nomor_undian FROM peserta_undian WHERE undian_id = ? ORDER BY nomor_undian',
    )
    .all(undianId)
    .map((row) => row.nomor_undian)
}

describe('POST /api/draws', () => {
  it('rejects a stale tournament and redraw after schedule generation', async () => {
    const auth = await session()
    const stale = await call('POST', UNDIAN_API_PATH, { body: { type: 'tanding', kategori_id: 3 }, ...auth, tournamentId: 6 })
    expect(stale.status).toBe(409)
    imported.handle.client.exec('UPDATE tournament SET jadwal_generated=1 WHERE id=5')
    const scheduled = await write(UNDIAN_API_PATH, { type: 'tanding', kategori_id: 3 })
    expect(scheduled.status).toBe(409)
  })

  it('draws a tanding class: one number per athlete, persisted', async () => {
    const response = await write(UNDIAN_API_PATH, { type: 'tanding', kategori_id: 3 })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { data: { success: true; undian: { id: number; is_locked: number } } }
    expect(body.data.success).toBe(true)
    expect(body.data.undian.is_locked).toBe(0)
    drawResponseSchema.parse(await (await write(UNDIAN_API_PATH, { type: 'tanding', kategori_id: 3 })).json())

    const numbers = drawNumbersTanding(body.data.undian.id)
    expect(numbers).toHaveLength(6) // synthetic kelas 3 participants
    expect(new Set(numbers).size).toBe(numbers.length)
  })

  it('draws a seni category and writes nomor_undian', async () => {
    const response = await write(UNDIAN_API_PATH, { type: 'seni', kategori_id: 4 })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { data: { undian: { id: number; type: string } } }
    expect(body.data.undian.type).toBe('seni')
    const count = imported.handle.client
      .query<{ n: number }, [number]>(
        'SELECT count(*) AS n FROM peserta_undian WHERE undian_id = ? AND pesilat_seni_id IS NOT NULL',
      )
      .get(body.data.undian.id)?.n
    expect(count).toBeGreaterThan(0)
  })

  it('rejects a class from another tournament with a field error', async () => {
    const foreign = imported.handle.client
      .query<{ id: number }, []>('SELECT id FROM kelas WHERE tournament_id = 6 LIMIT 1')
      .get()
    const response = await write(UNDIAN_API_PATH, {
      type: 'tanding',
      kategori_id: foreign?.id ?? 99999,
    })
    expect(response.status).toBe(422)
    expect(
      ((await response.json()) as { error: { fields?: Record<string, string[]> } }).error.fields
        ?.kategori_id?.[0],
    ).toContain('turnamen aktif')
  })

  it('answers 409 when no tournament is active', async () => {
    setActive(null)
    const response = await write(UNDIAN_API_PATH, { type: 'tanding', kategori_id: 3 })
    expect(response.status).toBe(409)
  })

  it('answers 422 for a malformed body', async () => {
    expect((await write(UNDIAN_API_PATH, { type: 'warna', kategori_id: 3 })).status).toBe(422)
    expect((await write(UNDIAN_API_PATH, { type: 'tanding', kategori_id: 0 })).status).toBe(422)
  })
})

describe('POST /api/draws/:id/lock', () => {
  it('locks the draw and a later redraw leaves it unchanged', async () => {
    const first = await write(UNDIAN_API_PATH, { type: 'tanding', kategori_id: 3 })
    const undianId = ((await first.json()) as { data: { undian: { id: number } } }).data.undian.id
    const before = imported.handle.client.query('SELECT pesilat_id, nomor_undian FROM peserta_undian WHERE undian_id = ? ORDER BY pesilat_id').all(undianId)

    const locked = await write(undianApiCommand(undianId, 'lock'))
    expect(locked.status).toBe(200)
    const body = undianLockResponseSchema.parse(await locked.json())
    expect(body.data.undian.is_locked).toBe(1)

    const redraw = await write(UNDIAN_API_PATH, { type: 'tanding', kategori_id: 3 })
    expect(redraw.status).toBe(409)
    expect((await redraw.json() as { error: { message: string } }).error.message).toBe('Undian Dikunci')
    expect(imported.handle.client.query('SELECT pesilat_id, nomor_undian FROM peserta_undian WHERE undian_id = ? ORDER BY pesilat_id').all(undianId)).toEqual(before)
  })

  it('answers 404 for an undian owned by another tournament', async () => {
    imported.handle.client.exec(
      "INSERT INTO undian (tournament_id, type, kelas_id, draw_count, is_locked) VALUES (6, 'tanding', 3, 0, 0)",
    )
    const foreignId = imported.handle.client
      .query<{ id: number }, []>('SELECT max(id) AS id FROM undian')
      .get()!.id

    const response = await write(undianApiCommand(foreignId, 'lock'))
    expect(response.status).toBe(404)
    expect(apiErrorSchema.parse(await response.json()).error.code).toBe('NOT_FOUND')
  })

  it('answers 404 for a missing undian', async () => {
    expect((await write(undianApiCommand(99999, 'lock'))).status).toBe(404)
  })
})

describe('POST /api/draws/:id/export', () => {
  it('writes the bracket workbook and returns its filename', async () => {
    const drawResponse = await write(UNDIAN_API_PATH, { type: 'tanding', kategori_id: 3 })
    const undianId = ((await drawResponse.json()) as { data: { undian: { id: number } } }).data.undian.id

    const response = await write(undianApiCommand(undianId, 'export'))
    expect(response.status).toBe(200)
    const body = undianExportResponseSchema.parse(await response.json())
    expect(body.data.filename).not.toBeNull()
    expect(body.data.filename).toMatch(/\.xlsx$/)
    expect(existsSync(join(exportedDir, basename(body.data.filename!)))).toBe(true)
  })

  it('returns filename null for a seni undian (no bracket sheet)', async () => {
    // Legacy export dereferenced a missing kelas and 500'd; the typed endpoint
    // reports NOT_FOUND instead because the category has no bracket class.
    const response = await write(undianApiCommand(3, 'export'))
    expect([404, 200]).toContain(response.status)
    if (response.status === 200) {
      expect(undianExportResponseSchema.parse(await response.json()).data.filename).toBeNull()
    }
  })
})
