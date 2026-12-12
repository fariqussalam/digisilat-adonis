import { afterEach, beforeEach, expect, it } from 'bun:test'
import { createApiModule } from '../../src/modules/api'
import { signCsrfSecret, CSRF_COOKIE_NAME } from '../../src/http/csrf'
import { importSeedIntoTemp, type TempImport } from '../db/helpers'

let fixture: TempImport
let api: ReturnType<typeof createApiModule>
const secret = '0123456789abcdef0123456789abcdef'

beforeEach(() => {
  fixture = importSeedIntoTemp()
  api = createApiModule({ database: () => fixture.handle.db })
})
afterEach(() => fixture.close())
function request(path: string, body: unknown, tournamentId = '5') {
  return api.fetch(new Request(`http://localhost/api/live/${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie: `${CSRF_COOKIE_NAME}=${signCsrfSecret(secret)}`,
      'x-csrf-token': secret, 'x-tournament-id': tournamentId }, body: JSON.stringify(body),
  }))
}

it('starts and stops Tanding while rejecting stale tournament and arena data', async () => {
  expect((await request('tanding/start-stop', { id: 13, nomor_gelanggang: 1 }, '6')).status).toBe(409)
  expect((await request('tanding/start-stop', { id: 13, nomor_gelanggang: 2 })).status).toBe(409)
  expect((await request('tanding/start-stop', { id: 13, nomor_gelanggang: 1 })).status).toBe(200)
  expect(fixture.handle.client.query<{ status: string }, []>('SELECT status FROM pertandingan WHERE id = 13').get()!.status).toBe('BERJALAN')
  expect((await request('tanding/start-stop', { id: 13, nomor_gelanggang: 1, status: 'BELUM_DIMULAI' })).status).toBe(200)
  expect(fixture.handle.client.query<{ status: string }, []>('SELECT status FROM pertandingan WHERE id = 13').get()!.status).toBe('BELUM_DIMULAI')
})

it('starts Seni without changing completed performances and rejects stale pool', async () => {
  fixture.handle.client.exec("UPDATE pertandingan_seni SET status = 'SELESAI' WHERE id = 5")
  expect((await request('seni/start-stop', { id: 4, nomor_pool: 2 })).status).toBe(409)
  expect((await request('seni/start-stop', { id: 4, nomor_pool: 1 })).status).toBe(200)
  expect(fixture.handle.client.query<{ status: string }, []>('SELECT status FROM pertandingan_seni WHERE id = 4').get()!.status).toBe('BERJALAN')
  expect(fixture.handle.client.query<{ status: string }, []>('SELECT status FROM pertandingan_seni WHERE id = 5').get()!.status).toBe('SELESAI')
})

it('announces a selected winner, with clear errors for stale and invalid requests', async () => {
  const body = { pertandingan_id: 13, sudut: 'Biru', alasan_kemenangan: 'Menang Teknik' }
  expect((await request('tanding/announce', body, '6')).status).toBe(409)
  expect((await request('tanding/announce', { ...body, sudut: 'Pilih Sudut' })).status).toBe(422)
  expect((await request('tanding/announce', body)).status).toBe(200)
  expect(fixture.handle.client.query<{ pemenang: string }, []>('SELECT pemenang FROM pertandingan WHERE id = 13').get()!.pemenang).toBe('BIRU')
})
