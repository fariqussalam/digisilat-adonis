/** Downloads and printable documents used by the React screens. */
import { realpath } from 'node:fs/promises'
import { dirname } from 'node:path'
import { Elysia } from 'elysia'
import { ApiError, isApiError } from './errors'
import { apiErrorToResponse } from './http'
import { downloadBasename, resolveDownloadTarget } from '../service/draw'
import { renderPdf } from '../exports/pdf'

export interface OutputsOptions {
  exportedDir?: string
  /** Allows isolated tests to verify PDF requests without launching a browser. */
  renderPdf?: (url: string) => Promise<Buffer>
}

/** Paths owned by this module. Unknown paths must continue to the web router. */
export function isOutputPath(path: string): boolean {
  return path === '/file/download' || path === '/pertandingan/export-pdf'
}

function attachment(bytes: Uint8Array, filename: string, contentType: string): Response {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return new Response(bytes as BodyInit, { headers: {
    'content-type': contentType,
    'content-disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'cache-control': 'no-store',
  } })
}

/** Only score sheets from this app can be rendered by the server-side browser. */
function printableUrl(value: unknown, origin: string): string | null {
  if (typeof value !== 'string' || /[\\\u0000-\u001f]/.test(value)) return null
  try {
    const parsed = new URL(value, origin)
    if (parsed.origin !== origin || parsed.username || parsed.password) return null
    if (!/^\/turnamen\/\d+\/(?:tanding\/gelanggang\/\d+\/dewan|seni\/pool\/\d+\/dewan)$/.test(parsed.pathname)) return null
    return parsed.href
  } catch { return null }
}

export function createOutputsModule(options: OutputsOptions = {}) {
  return new Elysia({ name: 'digisilat.outputs' })
    .onError(({ error, code }) => {
      if (isApiError(error)) return apiErrorToResponse(error)
      if (code === 'NOT_FOUND') return new Response('Not Found', { status: 404 })
      console.error('[outputs] failed:', error)
      return new Response('Gagal membuat berkas.', { status: 500 })
    })
    .get('/file/download', async ({ query }) => {
      const target = resolveDownloadTarget(query.filename, { exportedDir: options.exportedDir })
      if (!target) throw new ApiError('NOT_FOUND', 'Berkas tidak ditemukan.')
      // A symlink inside an allowed directory must not escape that directory.
      try {
        const [file, parent] = await Promise.all([realpath(target), realpath(dirname(target))])
        if (dirname(file) !== parent || !(await Bun.file(file).exists())) throw new Error('invalid file')
        return attachment(new Uint8Array(await Bun.file(file).arrayBuffer()), downloadBasename(file), 'application/octet-stream')
      } catch { throw new ApiError('NOT_FOUND', 'Berkas tidak ditemukan.') }
    })
    .post('/pertandingan/export-pdf', async ({ request, body }) => {
      const fields = body && typeof body === 'object' ? body as Record<string, unknown> : {}
      const url = printableUrl(fields.printed_url, new URL(request.url).origin)
      if (!url) throw new ApiError('BAD_REQUEST', 'Alamat lembar nilai tidak valid.')
      const bytes = await (options.renderPdf ?? renderPdf)(url)
      return new Response(new Uint8Array(bytes), { headers: { 'content-type': 'application/pdf', 'cache-control': 'no-store' } })
    })
}
