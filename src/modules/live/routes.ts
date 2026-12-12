/**
 * Live match API: screen data for the arena/pool pages and their role
 * screens, the realtime token, and the HTTP match controls.
 *
 *   GET  /api/live/token?type&matchId&role&judgeNo
 *   GET  /api/live/tanding/arenas/:nomor[/:halaman]
 *   GET  /api/live/seni/pools/:nomor[/:halaman]
 */
import { Elysia } from 'elysia'
import { z } from 'zod'
import { ApiError } from '../errors'
import { db as appDb, type Db } from '../../db/client'
import { findActiveTournament, findPertandingan, findPertandinganSeni, listPertandingan, listPertandinganSeni } from '../../db/repos'
import { mulaiPertandingan, pengumumanPemenangBaru } from '../../domain/tanding-live'
import { mulaiPertandinganSeni } from '../../domain/jadwal-seni'
import { getNilai } from '../../domain/jadwal-tanding'
import { broadcastMatchState } from '../../realtime/v2/broadcast'
import { guardUnsafeRequest } from '../http'
import { guardTournamentScope } from '../tournament-scope'
import { loadSeniHalamanScreen, loadSeniPoolScreen } from './seni-screens'
import { loadTandingGelanggangScreen, loadTandingHalamanScreen } from './tanding-screens'
import { loadLiveToken } from './token'

/** Wrap a loader result in `{ data }` unless it already is a full response. */
function envelope(result: unknown) {
  return result instanceof Response ? result : { data: result }
}

/** Query string as a flat record (first value wins), for the role screens. */
function queryRecord(request: Request): Record<string, string> {
  const record: Record<string, string> = {}
  for (const [key, value] of new URL(request.url).searchParams) if (!(key in record)) record[key] = value
  return record
}

const positiveId = z.coerce.number().int().positive()
const startBody = z.object({
  id: positiveId,
  nomor_gelanggang: z.union([z.string(), z.number()]).optional(),
  nomor_pool: z.union([z.string(), z.number()]).optional(),
  status: z.literal('BELUM_DIMULAI').optional(),
})
const announceBody = z.object({
  pertandingan_id: positiveId,
  sudut: z.enum(['Merah', 'Biru', 'merah', 'biru']),
  alasan_kemenangan: z.string().min(1),
  poin_merah: z.union([z.string(), z.number()]).optional(),
  poin_biru: z.union([z.string(), z.number()]).optional(),
  pemenang_juri: z.record(z.string(), z.string()).optional(),
})
const idParam = z.object({ id: positiveId })

export function createLiveModule(options: { readonly database?: () => Db } = {}) {
  const database = options.database ?? appDb
  function active(db: Db) {
    const row = findActiveTournament(db)
    if (!row) throw new ApiError('CONFLICT', 'Belum ada turnamen aktif.')
    return row
  }
  function tanding(db: Db, id: number) {
    const match = findPertandingan(id, db)
    if (!match || match.tournament_id !== active(db).id) throw new ApiError('NOT_FOUND', 'Pertandingan tidak ditemukan.')
    return match
  }
  return new Elysia({ prefix: '/live', name: 'api.live' })
    .onBeforeHandle(({ request }) => {
      guardUnsafeRequest(request)
      if (request.method !== 'GET' && request.method !== 'HEAD') guardTournamentScope(request, database())
    })
    .get('/token', ({ request }) => envelope(loadLiveToken(request, database())))
    .get('/tanding/arenas/:nomor', ({ params }) => ({ data: loadTandingGelanggangScreen(params.nomor, database()) }))
    .get('/tanding/arenas/:nomor/:halaman', ({ params, request }) => ({
      data: loadTandingHalamanScreen(params.nomor, params.halaman, queryRecord(request), database()),
    }))
    .get('/seni/pools/:nomor', ({ params }) => ({ data: loadSeniPoolScreen(params.nomor, database()) }))
    .get('/seni/pools/:nomor/:halaman', ({ params, request }) => ({
      data: loadSeniHalamanScreen(params.nomor, params.halaman, database(), request),
    }))
    .post('/tanding/start-stop', ({ body }) => {
      const db = database(), match = tanding(db, body.id)
      if (match.status === 'SELESAI') throw new ApiError('CONFLICT', 'Pertandingan sudah selesai.')
      if (body.nomor_gelanggang != null && Number(body.nomor_gelanggang) !== match.nomor_gelanggang)
        throw new ApiError('CONFLICT', 'Gelanggang telah berubah. Muat ulang jadwal.')
      const previous = listPertandingan({ tournamentId: match.tournament_id, nomorGelanggang: match.nomor_gelanggang ?? undefined }, db)
        .filter((row) => row.id !== match.id && row.status === 'BERJALAN' && match.nomor_gelanggang !== null)
      if (!mulaiPertandingan(match.id, match.nomor_gelanggang, body.status, db)) throw new ApiError('NOT_FOUND', 'Pertandingan tidak ditemukan.')
      broadcastMatchState(match.id, 'tanding')
      if (!body.status) for (const row of previous) broadcastMatchState(row.id, 'tanding')
      return { data: { success: true as const } }
    }, { body: startBody })
    .post('/seni/start-stop', ({ body }) => {
      const db = database(), tournament = active(db), match = findPertandinganSeni(body.id, db)
      if (!match || match.tournament_id !== tournament.id) throw new ApiError('NOT_FOUND', 'Penampilan tidak ditemukan.')
      if (match.status === 'SELESAI') throw new ApiError('CONFLICT', 'Penampilan sudah selesai.')
      if (body.nomor_pool != null && String(body.nomor_pool) !== '' && Number(body.nomor_pool) !== match.nomor_pool)
        throw new ApiError('CONFLICT', 'Pool telah berubah. Muat ulang jadwal.')
      const previous = listPertandinganSeni({ tournamentId: tournament.id }, db)
        .filter((row) => row.id !== match.id && row.nomor_pool === match.nomor_pool && row.status === 'BERJALAN')
      if (!mulaiPertandinganSeni({ id: match.id, nomor_pool: match.nomor_pool, status: body.status }, tournament.id, db))
        throw new ApiError('NOT_FOUND', 'Penampilan tidak ditemukan.')
      broadcastMatchState(match.id, 'seni')
      if (!body.status) for (const row of previous) broadcastMatchState(row.id, 'seni')
      return { data: { success: true as const } }
    }, { body: startBody })
    .get('/tanding/nilai/:id', ({ params }) => {
      const db = database()
      tanding(db, params.id)
      return { data: getNilai(params.id, db) }
    }, { params: idParam })
    .post('/tanding/announce', ({ body }) => {
      const db = database()
      tanding(db, body.pertandingan_id)
      const values: Record<string, unknown> = {}
      for (const [judge, winner] of Object.entries(body.pemenang_juri ?? {})) values[`pemenang_juri_${judge}`] = winner
      const result = pengumumanPemenangBaru({ ...body, values }, db)
      if (!result.ok) throw new ApiError('VALIDATION', result.error)
      broadcastMatchState(result.pertandingan.id, 'tanding')
      return { data: { success: true as const } }
    }, { body: announceBody })
}
