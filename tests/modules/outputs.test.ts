import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../../src/db/client'
import { runMigrations } from '../../src/db/migrate'
import { createApiModule } from '../../src/modules/api'
import { createOutputsModule } from '../../src/modules/outputs'

const dir = mkdtempSync(join(tmpdir(), 'digisilat-output-'))
const database = openDatabase(':memory:')
runMigrations(database.db)
const output = createOutputsModule({ database: () => database.db, exportedDir: dir, renderPdf: async (url) => Buffer.from(`PDF ${url}`) })
const api = createApiModule({ database: () => database.db })
const origin = 'http://localhost:3333'

beforeAll(() => {
  database.client.exec(`
    INSERT INTO tournament (id, nama, is_active) VALUES (1, 'Uji', 1), (2, 'Lain', 0);
    INSERT INTO kategori_seni (id, nama, tournament_id, jenis) VALUES (1, 'Tunggal Uji', 1, 'TUNGGAL'), (2, 'Lain', 2, 'TUNGGAL');
    INSERT INTO kontingen (id, nama, tournament_id) VALUES (1, 'Awan', 1), (2, 'Lain', 2);
    INSERT INTO pesilat_seni (id, nama, kategori_seni_id, kontingen_id, tournament_id) VALUES (1, 'Sintetis Ari', 1, 1, 1), (2, 'Rahasia Lain', 2, 2, 2);
    INSERT INTO pertandingan_seni (id, tournament_id, kategori_id, nomor_pool, nomor_penampil, pesilat_seni_id) VALUES (1, 1, 1, 1, '7', 1), (2, 2, 2, 1, '8', 2);
  `)
  writeFileSync(join(dir, 'uji.xlsx'), 'synthetic workbook')
  symlinkSync('/etc/passwd', join(dir, 'escape.xlsx'))
})
afterAll(() => { database.client.close(); rmSync(dir, { recursive: true, force: true }) })

function call(path: string, init?: RequestInit) { return output.fetch(new Request(`${origin}${path}`, init)) }
async function documentText(response: Response): Promise<string> {
  const file = join(dir, `doc-${crypto.randomUUID()}.docx`)
  await Bun.write(file, response)
  const result = Bun.spawnSync(['unzip', '-p', file, 'word/document.xml'])
  expect(result.exitCode).toBe(0)
  return result.stdout.toString()
}

describe('output routes with synthetic data', () => {
  it('prints only the active tournament and includes rows in the single-pool DOCX', async () => {
    for (const path of ['/pertandingan/cetak-jadwal/all-pool', '/pertandingan/cetak-jadwal/pool/1']) {
      const result = await call(path)
      expect(result.status).toBe(200)
      expect(result.headers.get('content-disposition')).toContain('.docx')
      const xml = await documentText(result)
      expect(xml).toContain('Sintetis Ari')
      expect(xml).not.toContain('Rahasia Lain')
    }
    expect((await call('/pertandingan/cetak-jadwal/pool/0')).status).toBe(400)
  })
  it('generates both Tanding DOCX variants on an empty schedule', async () => {
    for (const path of ['/pertandingan/cetak-jadwal-tanding/all', '/pertandingan/cetak-jadwal-gelanggang?nomor_gelanggang=1']) {
      const result = await call(path)
      expect(result.status).toBe(200)
      expect(await documentText(result)).toContain('Kelas')
    }
  })
  it('downloads only allowed real files', async () => {
    expect(await (await call('/file/download?filename=exported%2Fuji.xlsx')).text()).toBe('synthetic workbook')
    for (const filename of ['../../etc/passwd', 'exported/escape.xlsx', 'exported/missing.xlsx']) {
      expect((await call(`/file/download?filename=${encodeURIComponent(filename)}`)).status).toBe(404)
    }
  })
  it('checks CSRF and printable path before PDF rendering', async () => {
    const form = (url: string, token = '') => new URLSearchParams({ printed_url: url, _csrf: token })
    expect((await call('/pertandingan/export-pdf', { method: 'POST', body: form('/tanding/gelanggang/1/dewan') })).status).toBe(403)
    const session = await api.fetch(new Request(`${origin}/api/v2/csrf`))
    const token = ((await session.json()) as { data: { token: string } }).data.token
    const cookie = session.headers.getSetCookie().map((v) => v.split(';')[0]).join('; ')
    for (const path of ['http://evil.test/tanding/gelanggang/1/dewan', '/api/tournaments']) {
      expect((await call('/pertandingan/export-pdf', { method: 'POST', headers: { cookie }, body: form(path, token) })).status).toBe(400)
    }
    const result = await call('/pertandingan/export-pdf', { method: 'POST', headers: { cookie }, body: form('/tanding/gelanggang/1/dewan?for_printed=1', token) })
    expect(result.status).toBe(200)
    expect(await result.text()).toContain('/tanding/gelanggang/1/dewan?for_printed=1')
  })
})
