/** Real native listener, Chromium, and downloaded workbook with synthetic data. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { inflateSync } from 'node:zlib'
import ExcelJS from 'exceljs'
import puppeteer, { type Browser } from 'puppeteer-core'
import { resolveChromiumLibraryPath, resolveChromiumPath } from '../../src/exports/pdf'
import { importSeedIntoTemp, type TempImport } from '../db/helpers'
import { startAppServer, type RunningApp } from '../support/server'

let fixture: TempImport
let server: RunningApp
let browser: Browser
let token: string
let cookie: string

beforeAll(async () => {
  fixture = importSeedIntoTemp()
  fixture.handle.client.exec("UPDATE pertandingan SET status='BERJALAN' WHERE id=13; UPDATE pertandingan_seni SET status='BERJALAN' WHERE id=4; UPDATE tournament SET jadwal_generated=0 WHERE id=5")
  server = await startAppServer(fixture.dbFile)
  const session = await fetch(`${server.baseUrl}/api/v2/csrf`)
  token = ((await session.json()) as { data: { token: string } }).data.token
  cookie = session.headers.getSetCookie().map((item) => item.split(';')[0]).join('; ')
  const libs = await resolveChromiumLibraryPath()
  browser = await puppeteer.launch({ executablePath: await resolveChromiumPath(), headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    env: { ...process.env, ...(libs ? { LD_LIBRARY_PATH: libs } : {}) },
  })
}, 60000)

afterAll(async () => {
  await browser?.close()
  await server?.stop()
  fixture?.close()
})

function compressedPdfTextOperators(bytes: Buffer): string {
  // Chromium compresses the content stream. Inspect it as PDF content rather
  // than treating a non-empty HTTP response as proof of a rendered page.
  const input = bytes.toString('latin1')
  const streams: string[] = []
  for (const match of input.matchAll(/stream\r?\n/g)) {
    const start = match.index! + match[0].length
    const end = input.indexOf('endstream', start)
    if (end < 0) continue
    try { streams.push(inflateSync(new Uint8Array(bytes.subarray(start, end))).toString('latin1')) } catch { /* not a deflate stream */ }
  }
  return streams.join('\n')
}

describe('native file outputs', () => {
  for (const [path, expected] of [
    ['/tanding/gelanggang/1/dewan?for_printed=1', 'Atlet 10'],
    ['/seni/pool/1/dewan?for_printed=1', 'Seni 4'],
  ] as const) {
    it(`renders ${path} in Chromium and returns a real PDF`, async () => {
      const page = await browser.newPage()
      try {
        await page.goto(`${server.baseUrl}${path}`, { waitUntil: 'networkidle2' })
        await page.waitForFunction((name) => (globalThis as unknown as { document: { body: { innerText: string } } }).document.body.innerText.includes(name), { timeout: 10000 }, expected).catch(async (error) => {
          console.error('Printable page:', await page.evaluate(() => (globalThis as unknown as { document: { body: { innerText: string } } }).document.body.innerText))
          throw error
        })
        const body = await page.evaluate(() => (globalThis as unknown as { document: { body: { innerText: string } } }).document.body.innerText)
        expect(body).toContain('Piala Contoh')
        expect(body).toContain(expected)
        expect(body).not.toContain('Gagal memuat')
      } finally { await page.close() }
      const result = await fetch(`${server.baseUrl}/pertandingan/export-pdf`, {
        method: 'POST', headers: { cookie }, body: new URLSearchParams({ _csrf: token, printed_url: path }),
      })
      expect(result.status).toBe(200)
      expect(result.headers.get('content-type')).toContain('application/pdf')
      const pdf = Buffer.from(await result.arrayBuffer())
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
      expect(pdf.length).toBeGreaterThan(5000)
      expect(pdf.toString('latin1')).toMatch(/\/Type\s*\/Page\b/)
      expect(compressedPdfTextOperators(pdf)).toMatch(/\b(?:Tj|TJ)\b/)
    }, 60000)
  }

  it('exports, downloads and reads the actual draw workbook', async () => {
    const headers = { 'content-type': 'application/json', 'x-csrf-token': token, 'x-tournament-id': '5', cookie }
    const draw = await fetch(`${server.baseUrl}/api/draws`, { method: 'POST', headers, body: JSON.stringify({ type: 'tanding', kategori_id: 3 }) })
    expect(draw.status).toBe(200)
    const id = ((await draw.json()) as { data: { undian: { id: number } } }).data.undian.id
    const exported = await fetch(`${server.baseUrl}/api/draws/${id}/export`, { method: 'POST', headers })
    expect(exported.status).toBe(200)
    const filename = ((await exported.json()) as { data: { filename: string } }).data.filename
    const download = await fetch(`${server.baseUrl}/file/download?filename=${encodeURIComponent(filename)}`)
    expect(download.status).toBe(200)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(await download.arrayBuffer() as never)
    expect(workbook.worksheets.map((sheet) => sheet.name).sort()).toEqual(['B_6', 'D_6'])
    const sheet = workbook.getWorksheet('D_6')!
    const names = Array.from({ length: 6 }, (_, index) => String(sheet.getCell(index + 3, 2).value)).sort()
    expect(names).toEqual(['Atlet 2', 'Atlet 3', 'Atlet 4', 'Atlet 5', 'Atlet 6', 'Atlet 7'])
  }, 60000)
})
