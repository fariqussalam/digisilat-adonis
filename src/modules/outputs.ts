/** Downloads and printable documents used by the React screens. */
import { realpath } from 'node:fs/promises'
import { dirname } from 'node:path'
import { Elysia } from 'elysia'
import { db as appDb, type Db } from '../db/client'
import { findActiveTournament } from '../db/repos'
import { ApiError, isApiError } from '../api/errors'
import { parseCookies } from '../http/cookies'
import { extractCsrfToken, readCsrfState, verifyCsrfToken } from '../http/csrf'
import { isSameOriginRequest } from '../http/guards'
import { apiErrorToResponse } from './http'
import { buildCetakJadwalGelanggang, buildCetakSemuaJadwal } from '../domain/jadwal-tanding'
import { buildSeniPrintList, groupSeniPoolRows } from '../domain/jadwal-seni'
import { downloadBasename, resolveDownloadTarget } from '../domain/undian'
import { renderDocx } from '../exports/docx'
import { jadwalSeniAllPoolFilename, jadwalSeniPoolFilename } from '../exports/filenames'
import { renderPdf } from '../exports/pdf'

export interface OutputsOptions {
  database?: () => Db
  exportedDir?: string
  uploadsDirectory?: string
  /** Allows isolated tests to verify PDF requests without launching a browser. */
  renderPdf?: (url: string) => Promise<Buffer>
}

/** Paths owned by this module. Unknown paths must continue to the web router. */
export function isOutputPath(path: string): boolean {
  return path === '/file/download' || path === '/pertandingan/export-pdf' ||
    path === '/pertandingan/cetak-jadwal-tanding/all' ||
    path === '/pertandingan/cetak-jadwal-gelanggang' ||
    path === '/pertandingan/cetak-jadwal/all-pool' ||
    /^\/pertandingan\/cetak-jadwal\/pool\/[^/]+$/.test(path)
}

function attachment(bytes: Uint8Array, filename: string, contentType: string): Response {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return new Response(bytes, { headers: {
    'content-type': contentType,
    'content-disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'cache-control': 'no-store',
  } })
}

function tournament(database: Db): number {
  const active = findActiveTournament(database)
  if (!active) throw new ApiError('CONFLICT', 'Belum ada turnamen aktif.')
  return active.id
}

/** Only score sheets from this app can be rendered by the server-side browser. */
function printableUrl(value: unknown, origin: string): string | null {
  if (typeof value !== 'string' || /[\\\u0000-\u001f]/.test(value)) return null
  try {
    const parsed = new URL(value, origin)
    if (parsed.origin !== origin || parsed.username || parsed.password) return null
    if (!/^\/(?:tanding\/gelanggang\/\d+\/dewan|seni\/pool\/\d+\/dewan)$/.test(parsed.pathname)) return null
    return parsed.href
  } catch { return null }
}

export function createOutputsModule(options: OutputsOptions = {}) {
  const database = options.database ?? appDb
  return new Elysia({ name: 'digisilat.outputs' })
    .onError(({ error, code }) => {
      if (isApiError(error)) return apiErrorToResponse(error)
      if (code === 'NOT_FOUND') return new Response('Not Found', { status: 404 })
      console.error('[outputs] failed:', error)
      return new Response('Gagal membuat berkas.', { status: 500 })
    })
    .get('/file/download', async ({ query }) => {
      const target = resolveDownloadTarget(query.filename, { exportedDir: options.exportedDir, uploadsDir: options.uploadsDirectory })
      if (!target) throw new ApiError('NOT_FOUND', 'Berkas tidak ditemukan.')
      // A symlink inside an allowed directory must not escape that directory.
      try {
        const [file, parent] = await Promise.all([realpath(target), realpath(dirname(target))])
        if (dirname(file) !== parent || !(await Bun.file(file).exists())) throw new Error('invalid file')
        return attachment(new Uint8Array(await Bun.file(file).arrayBuffer()), downloadBasename(file), 'application/octet-stream')
      } catch { throw new ApiError('NOT_FOUND', 'Berkas tidak ditemukan.') }
    })
    .get('/pertandingan/cetak-jadwal-tanding/all', async ({ query }) => {
      const db = database()
      const result = await buildCetakSemuaJadwal({ kelas: query.kelas }, tournament(db), { database: db })
      return attachment(new Uint8Array(result.buffer), result.filename, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    })
    .get('/pertandingan/cetak-jadwal-gelanggang', async ({ query }) => {
      const db = database()
      const result = await buildCetakJadwalGelanggang({ kelas: query.kelas, nomor_gelanggang: query.nomor_gelanggang }, tournament(db), { database: db })
      return attachment(new Uint8Array(result.buffer), result.filename, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    })
    .get('/pertandingan/cetak-jadwal/all-pool', async ({ query }) => {
      const db = database()
      const rows = buildSeniPrintList(tournament(db), { kategori: query.kategori, nomorPool: 'not_null', includePool: true }, db)
      const bytes = await renderDocx('template-pool-list.docx', { pool: groupSeniPoolRows(rows) })
      return attachment(new Uint8Array(bytes), jadwalSeniAllPoolFilename(), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    })
    .get('/pertandingan/cetak-jadwal/pool/:nomorPool', async ({ params, query }) => {
      if (!/^\d+$/.test(params.nomorPool) || Number(params.nomorPool) < 1) throw new ApiError('BAD_REQUEST', 'Nomor pool tidak valid.')
      const db = database()
      const rows = buildSeniPrintList(tournament(db), { kategori: query.kategori, nomorPool: params.nomorPool, includePool: true }, db)
      // The original passed the wrong template shape and printed no rows.
      const bytes = await renderDocx('template-pool-list.docx', { pool: [{ idx: 1, nomor_pool: params.nomorPool, pertandinganList: rows }] })
      return attachment(new Uint8Array(bytes), jadwalSeniPoolFilename(params.nomorPool), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    })
    .post('/pertandingan/export-pdf', async ({ request, body }) => {
      const fields = body && typeof body === 'object' ? body as Record<string, unknown> : {}
      const state = readCsrfState(parseCookies(request.headers.get('cookie')))
      if (!isSameOriginRequest(request) || !verifyCsrfToken(state.secret, extractCsrfToken(request, fields))) {
        throw new ApiError('FORBIDDEN', 'Invalid CSRF token')
      }
      const url = printableUrl(fields.printed_url, new URL(request.url).origin)
      if (!url) throw new ApiError('BAD_REQUEST', 'Alamat lembar nilai tidak valid.')
      const bytes = await (options.renderPdf ?? renderPdf)(url)
      return new Response(new Uint8Array(bytes), { headers: { 'content-type': 'application/pdf', 'cache-control': 'no-store' } })
    })
}
