/**
 * Tanding live pages + HTTP contract (P4).
 *
 * - `/tanding/gelanggang/1` is byte-compared to the legacy fixture
 *   (`legacy/fixtures/http/tanding-gelanggang-1`) after the same CSRF masking the
 *   verify harness uses.
 * - the four live screens (`dewan|display|juri|timer`) must render (the fixtures
 *   do not cover them — audit 01 §14.9 documents that legacy 500s whenever no
 *   match is running).
 * - the whitelist rejects unknown screens with 404 (plan §6 #7).
 * - every mutation keeps the legacy status codes/redirects and DB effects.
 * - the PDF export really produces a `%PDF` body and the SSRF guard rejects
 *   non-app URLs.
 *
 * The real `src/server.ts` runs in a subprocess against a disposable copy of the
 * golden seed (see helpers.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { resolvePrintedUrl } from '../../../src/http/handlers/tanding'
import {
  createTempApp,
  fixtureBody,
  fixtureMeta,
  normaliseHtml,
  openSession,
  postForm,
  queryOne,
  redirectPath,
  startTandingServer,
  type RunningServer,
  type Session,
  type TempApp,
} from './helpers'

let app: TempApp
let server: RunningServer
let session: Session

beforeAll(async () => {
  app = createTempApp()
  server = await startTandingServer(app.dbFile)
  session = await openSession(server.baseUrl)
})

afterAll(async () => {
  await server?.stop()
  app?.close()
})

function dbValue<T = Record<string, unknown>>(sql: string, ...params: (string | number | null)[]): T | null {
  return queryOne<T>(app.dbFile, sql, ...params)
}

/* ------------------------------------------------------------------------- */
/* Page parity and rendering                                                  */
/* ------------------------------------------------------------------------- */

describe('operator page parity', () => {
  it('/tanding/gelanggang/1 is byte-identical to the legacy fixture', async () => {
    const meta = fixtureMeta('tanding-gelanggang-1')
    const response = await fetch(`${server.baseUrl}/tanding/gelanggang/1`)
    expect(response.status).toBe(meta.status)
    expect(response.headers.get('content-type')).toBe(meta.headers['content-type'])
    expect(response.headers.get('x-frame-options')).toBe(meta.headers['x-frame-options'])
    expect(response.headers.get('x-content-type-options')).toBe(meta.headers['x-content-type-options'])

    const body = normaliseHtml(await response.text())
    if (body !== fixtureBody('tanding-gelanggang-1')) {
      throw new Error('tanding admin page differs from the legacy fixture')
    }
  })
})

describe('live screens render without throwing', () => {
  const screens = [
    { halaman: 'dewan', marker: 'js-data-pertandingan__merah-nama' },
    { halaman: 'display', marker: 'js-tanding-display' },
    { halaman: 'juri', marker: 'js-tanding-juri' },
    { halaman: 'timer', marker: 'js-timer-clock' },
  ] as const

  for (const screen of screens) {
    it(`/tanding/gelanggang/1/${screen.halaman} renders the ${screen.halaman} screen`, async () => {
      const response = await fetch(`${server.baseUrl}/tanding/gelanggang/1/${screen.halaman}`)
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
      const html = await response.text()
      expect(html).toContain(screen.marker)
      expect(html).not.toContain('501 Not Implemented')
      // The layout exposes the active match id to the socket client.
      expect(html).toContain('name="pertandingan_id"')
    })
  }

  it('passes the request query through to the views (request_params)', async () => {
    const response = await fetch(
      `${server.baseUrl}/tanding/gelanggang/1/juri?nomor_juri=3`,
    )
    expect(response.status).toBe(200)
    // `tanding/juri.edge:6-8` passes the judge into the hidden `nomorJuri` input.
    const html = await response.text()
    expect(html).toContain('name="nomorJuri" value="3"')
  })
})

describe('halaman whitelist / error states (plan §6 #7)', () => {
  it('404s an unknown screen name instead of interpolating the view path', async () => {
    for (const halaman of ['setup', 'DEWANX', '..%2F..%2Findex', 'dewan.edge']) {
      const response = await fetch(
        `${server.baseUrl}/tanding/gelanggang/1/${encodeURIComponent(halaman)}`,
      )
      expect({ halaman, status: response.status }).toEqual({ halaman, status: 404 })
    }
  })

  it('404s a live screen when no match is running in that arena', async () => {
    const response = await fetch(`${server.baseUrl}/tanding/gelanggang/2/dewan`)
    expect(response.status).toBe(404)
  })

  it('renders the gelanggang page even without a running match', async () => {
    const response = await fetch(`${server.baseUrl}/tanding/gelanggang/2`)
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).toContain('Gelanggang 2')
  })
})

/* ------------------------------------------------------------------------- */
/* Match lifecycle                                                            */
/* ------------------------------------------------------------------------- */

describe('POST /pertandingan/jadwal/mulai-pertandingan', () => {
  it('302s to /pertandingan/jadwal/tanding and moves the arena to match 14', async () => {
    const response = await postForm(server.baseUrl, '/pertandingan/jadwal/mulai-pertandingan', session, {
      id: '14',
      nomor_gelanggang: '1',
    })
    expect(response.status).toBe(302)
    expect(redirectPath(response)).toBe('/pertandingan/jadwal/tanding')

    expect(dbValue<{ status: string }>('SELECT status FROM pertandingan WHERE id = 14')!.status).toBe(
      'BERJALAN',
    )
    expect(dbValue<{ status: string }>('SELECT status FROM pertandingan WHERE id = 18')!.status).toBe(
      'BELUM_DIMULAI',
    )

    // The live screens now resolve the newly started match.
    const dewan = await fetch(`${server.baseUrl}/tanding/gelanggang/1/dewan`)
    expect(dewan.status).toBe(200)
    const html = await dewan.text()
    expect(html).toContain('name="pertandingan_id" value="14"')
  })

  it('Hentikan (explicit status) only touches the posted match', async () => {
    const response = await postForm(server.baseUrl, '/pertandingan/jadwal/mulai-pertandingan', session, {
      id: '14',
      nomor_gelanggang: '1',
      status: 'BELUM_DIMULAI',
    })
    expect(response.status).toBe(302)
    expect(dbValue<{ status: string }>('SELECT status FROM pertandingan WHERE id = 14')!.status).toBe(
      'BELUM_DIMULAI',
    )
    // Nothing is running now; the live screen 404s (legacy 500) and restarting
    // resolves again.
    expect((await fetch(`${server.baseUrl}/tanding/gelanggang/1/dewan`)).status).toBe(404)
    await postForm(server.baseUrl, '/pertandingan/jadwal/mulai-pertandingan', session, {
      id: '14',
      nomor_gelanggang: '1',
    })
    expect((await fetch(`${server.baseUrl}/tanding/gelanggang/1/dewan`)).status).toBe(200)
  })
})

/* ------------------------------------------------------------------------- */
/* Winner announcements                                                       */
/* ------------------------------------------------------------------------- */

describe('POST /tanding/pengumuman-pemenang (legacy JSON API)', () => {
  it('answers {"success":true} and stores the announcement', async () => {
    const response = await postForm(server.baseUrl, '/tanding/pengumuman-pemenang', session, {
      pertandingan_id: '14',
      sudut: 'merah',
      alasan: 'Menang Angka',
      skor_merah: '5',
      skor_biru: '4',
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(await response.json()).toEqual({ success: true })

    const row = dbValue<{
      pemenang: string
      alasan_kemenangan: string
      alasan_kemenangan_label: string
      skor_merah: number
      skor_biru: number
    }>('SELECT pemenang, alasan_kemenangan, alasan_kemenangan_label, skor_merah, skor_biru FROM pertandingan WHERE id = 14')!
    expect(row).toEqual({
      pemenang: 'MERAH',
      alasan_kemenangan: 'MENANG_ANGKA',
      alasan_kemenangan_label: 'Menang Angka',
      skor_merah: 5,
      skor_biru: 4,
    })
  })

  it('404s an unknown match like findOrFail', async () => {
    const response = await postForm(server.baseUrl, '/tanding/pengumuman-pemenang', session, {
      pertandingan_id: '9999',
      sudut: 'merah',
      alasan: 'Menang Angka',
    })
    expect(response.status).toBe(404)
  })
})

describe('POST /tanding/pengumuman-pemenang-baru (dewan form)', () => {
  it('302s to the same-origin posted url', async () => {
    const response = await postForm(server.baseUrl, '/tanding/pengumuman-pemenang-baru', session, {
      pertandingan_id: '14',
      sudut: 'biru',
      alasan_kemenangan: 'Menang Angka',
      poin_merah: '2',
      poin_biru: '6',
      pemenang_juri_1: 'merah',
      pemenang_juri_2: 'biru',
      url: '/tanding/gelanggang/1/dewan',
    })
    expect(response.status).toBe(302)
    expect(redirectPath(response)).toBe('/tanding/gelanggang/1/dewan')

    const row = dbValue<{ pemenang: string; skor_merah: number; skor_biru: number; hasil_seri: string }>(
      'SELECT pemenang, skor_merah, skor_biru, hasil_seri FROM pertandingan WHERE id = 14',
    )!
    expect(row.pemenang).toBe('BIRU')
    expect(row.skor_merah).toBe(2)
    expect(row.skor_biru).toBe(6)
    expect(JSON.parse(row.hasil_seri)).toEqual([
      { nomor_juri: '1', pemenang: 'merah' },
      { nomor_juri: '2', pemenang: 'biru' },
    ])

    // Status stays BERJALAN (legacy parity) so the redirect target still renders
    // the dewan page with the announced winner.
    const dewan = await fetch(`${server.baseUrl}/tanding/gelanggang/1/dewan`)
    expect(dewan.status).toBe(200)
  })

  it('neutralises the open redirect: external url → /', async () => {
    const response = await postForm(server.baseUrl, '/tanding/pengumuman-pemenang-baru', session, {
      pertandingan_id: '14',
      sudut: 'merah',
      alasan_kemenangan: 'Menang Mutlak',
      url: 'https://evil.example/phish',
    })
    expect(response.status).toBe(302)
    expect(redirectPath(response)).toBe('/')
  })
})

/* ------------------------------------------------------------------------- */
/* PDF export                                                                 */
/* ------------------------------------------------------------------------- */

describe('POST /pertandingan/export-pdf', () => {
  it('renders the dewan print page to a real PDF (octet-stream, inline)', async () => {
    const response = await postForm(server.baseUrl, '/pertandingan/export-pdf', session, {
      printed_url: '/tanding/gelanggang/1/dewan?for_printed=1',
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/octet-stream')
    // Legacy sent no Content-Disposition: the browser shows the PDF inline.
    expect(response.headers.get('content-disposition')).toBeNull()

    const bytes = new Uint8Array(await response.arrayBuffer())
    expect(bytes.length).toBeGreaterThan(1000)
    expect(new TextDecoder().decode(bytes.subarray(0, 5))).toBe('%PDF-')
  }, 120_000)

  it('rejects a non-app printed_url (SSRF fix, plan §6 #2)', async () => {
    for (const printedUrl of [
      'file:///etc/passwd',
      'http://169.254.169.254/latest/meta-data/',
      '//evil.example/tanding/gelanggang/1/dewan',
      'javascript:alert(1)',
      '',
    ]) {
      const response = await postForm(server.baseUrl, '/pertandingan/export-pdf', session, {
        printed_url: printedUrl,
      })
      expect({ printedUrl, status: response.status }).toEqual({ printedUrl, status: 400 })
    }
  })
})

describe('resolvePrintedUrl — same-origin path or own origin only', () => {
  const origin = 'http://127.0.0.1:3000'

  it('resolves same-origin paths', () => {
    expect(resolvePrintedUrl('/tanding/gelanggang/1/dewan?for_printed=1', origin)).toBe(
      'http://127.0.0.1:3000/tanding/gelanggang/1/dewan?for_printed=1',
    )
    expect(resolvePrintedUrl(['/a'], origin)).toBe('http://127.0.0.1:3000/a')
    expect(resolvePrintedUrl('http://127.0.0.1:3000/a', origin)).toBe('http://127.0.0.1:3000/a')
  })

  it('rejects everything else', () => {
    for (const raw of [
      'https://evil.example/',
      'http://127.0.0.1:3001/a',
      '//evil.example/a',
      '/\\evil.example',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'not a url',
      '',
      undefined,
    ]) {
      expect({ raw, url: resolvePrintedUrl(raw as never, origin) }).toEqual({ raw, url: null })
    }
  })
})
