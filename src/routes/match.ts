import { Elysia } from 'elysia'
import { z } from 'zod'
import { liveSeniHalamanGetHandler } from '../handlers/live_seni_halaman_get_handler'
import { liveSeniStartStopHandler } from '../handlers/live_seni_start_stop_handler'
import { liveTandingAnnounceHandler } from '../handlers/live_tanding_announce_handler'
import { liveTandingStartStopHandler } from '../handlers/live_tanding_start_stop_handler'
import { liveTokenGetHandler, liveTokenQuerySchema } from '../handlers/live_token_get_handler'
import { SENI_HALAMAN_LIST, getSeniPoolData } from '../service/schedule-seni'
import { getNilai } from '../service/schedule-tanding'
import { buildSeniPoolScreen } from '../service/seni'
import { loadTandingGelanggangScreen, loadTandingHalamanScreen, requireTandingInTournament } from '../service/tanding'
import { resolveTournament, tidSchema } from './context'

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

export const matchRoutes = new Elysia()
  .group('/turnamen/:tid', (app) => app
    .resolve(resolveTournament)
    .get('/live/token', liveTokenGetHandler, { query: liveTokenQuerySchema })
    .get('/live/tanding/arenas/:nomor', ({ db, tournament, params }) => ({ data: loadTandingGelanggangScreen(db, tournament, params.nomor) }))
    .get('/live/tanding/arenas/:nomor/:halaman', ({ db, tournament, params, query }) => ({
      data: loadTandingHalamanScreen(db, tournament, params.nomor, params.halaman, query),
    }))
    .get('/live/seni/pools/:nomor', ({ db, tournament, params }) => ({
      data: buildSeniPoolScreen(tournament, params.nomor, getSeniPoolData(params.nomor, tournament.id, db), SENI_HALAMAN_LIST),
    }))
    .get('/live/seni/pools/:nomor/:halaman', liveSeniHalamanGetHandler)
    .post('/live/tanding/start-stop', liveTandingStartStopHandler, { body: startBody })
    .post('/live/seni/start-stop', liveSeniStartStopHandler, { body: startBody })
    .get('/live/tanding/nilai/:id', ({ db, tournament, params }) => {
      requireTandingInTournament(db, tournament.id, params.id)
      return { data: getNilai(params.id, db) }
    }, { params: z.object({ tid: tidSchema, id: positiveId }) })
    .post('/live/tanding/announce', liveTandingAnnounceHandler, { body: announceBody }),
  )
