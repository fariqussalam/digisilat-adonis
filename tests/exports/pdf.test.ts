/**
 * PDF print smoke test.
 *
 * Starts a tiny local print page (synthetic legacy-shaped markup, no DB),
 * renders it with the real puppeteer-core + Chromium path resolution, and
 * asserts the output is a one-or-more-page US-Letter-landscape PDF.
 *
 * `renderPdf` auto-discovers the Chromium shared-library directory (this host:
 * `/tmp/visfes-browser-libs.*` / `CHROMIUM_LIBS`) and retries `--no-sandbox`
 * when the host sandbox is unusable, so this test runs unconditionally — a
 * broken PDF pipeline must fail P0.5, not skip. If Chromium cannot start, the
 * error contains the exact `ldd` output.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  PDF_VIEWPORT,
  renderPdf,
  resolveChromiumLibraryPath,
  resolveChromiumPath,
} from '../../src/exports/pdf'

const PRINT_PAGE = `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <title>DigiSilat print smoke</title>
  <style>
    @page { size: Letter landscape; margin: 0; }
    body { font-family: Arial, Helvetica, sans-serif; margin: 12px; }
    .printed-container-15 { width: 15cm; }
    table { border-collapse: collapse; width: 100%; }
    th, td { border: 1px solid #000; padding: 4px 6px; font-size: 10px; }
    th { background: #d9d9d9; }
  </style>
</head>
<body>
  <div class="printed-container-15">
    <h3>JADWAL TANDING</h3>
    <table>
      <thead><tr><th>Partai</th><th>Gelanggang</th><th>Kelas</th><th>Merah</th><th>Biru</th></tr></thead>
      <tbody>
        <tr><td>1</td><td>1</td><td>A Putra</td><td>Andi Pratama (Makassar)</td><td>Budi Santoso (Gowa)</td></tr>
        <tr><td>2</td><td>1</td><td>A Putra</td><td>Cici Lestari (Maros)</td><td>Dodi Saputra (Palu)</td></tr>
      </tbody>
    </table>
  </div>
</body>
</html>`

const tempDirs: string[] = []
const servers: Array<{ stop: (force?: boolean) => void }> = []

afterAll(async () => {
  for (const server of servers) server.stop(true)
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('renderPdf guards', () => {
  test('rejects non-http(s) URLs before launching a browser', async () => {
    await expect(renderPdf('file:///etc/passwd')).rejects.toThrow(/only http\(s\) URLs/)
    await expect(renderPdf('not a url')).rejects.toThrow(/invalid URL/)
  })

  test('CHROMIUM_LIBS selects the shared-library directory', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'digisilat-chromium-libs-'))
    tempDirs.push(dir)
    await Bun.write(join(dir, 'libatk-1.0.so.0'), '')

    const previous = process.env.CHROMIUM_LIBS
    process.env.CHROMIUM_LIBS = dir
    try {
      expect(await resolveChromiumLibraryPath()).toBe(dir)
    } finally {
      if (previous === undefined) delete process.env.CHROMIUM_LIBS
      else process.env.CHROMIUM_LIBS = previous
    }
  })
})

test(
  'renders a synthetic legacy-shaped print page to a Letter-landscape PDF',
  async () => {
    const chromium = await resolveChromiumPath()
    const libs = await resolveChromiumLibraryPath()
    console.log(
      `[exports/pdf smoke] chromium=${chromium} libs=${libs ?? '(system)'} viewport=${PDF_VIEWPORT.width}x${PDF_VIEWPORT.height}`,
    )

    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(request) {
        const { pathname } = new URL(request.url)
        if (pathname === '/print') {
          return new Response(PRINT_PAGE, {
            headers: { 'content-type': 'text/html; charset=utf-8' },
          })
        }
        if (pathname === '/favicon.ico') return new Response(null, { status: 204 })
        return new Response('not found', { status: 404 })
      },
    })
    servers.push(server)

    try {
      const pdf = await renderPdf(`${server.url.origin}/print`)

      const latin = pdf.toString('latin1')
      const pages = (latin.match(/\/Type\s*\/Page[^s]/g) ?? []).length
      const mediaBox = latin.match(/\/MediaBox\s*\[([^\]]+)\]/)?.[1]

      console.log(
        `[exports/pdf smoke] bytes=${pdf.length} pages=${pages} mediaBox=[${mediaBox ?? '?'}]`,
      )

      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
      expect(pages).toBeGreaterThanOrEqual(1)
      // US Letter landscape = 11in x 8.5in = 792 x 612 pt (legacy page.pdf
      // defaults + landscape:true; the rewrite passes format:'Letter').
      expect(mediaBox).toBe('0 0 792 612')

      const dir = await mkdtemp(join(tmpdir(), 'digisilat-pdf-'))
      tempDirs.push(dir)
      const file = join(dir, 'smoke.pdf')
      await Bun.write(file, pdf)
      const info = await stat(file)
      expect(info.size).toBe(pdf.length)
      expect(info.size).toBeGreaterThan(1_000)
    } finally {
      server.stop(true)
    }
  },
  180_000,
)
