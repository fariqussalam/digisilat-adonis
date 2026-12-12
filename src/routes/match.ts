/** match surface. One line per route; the work happens in `src/handlers/*_handler.ts`. */
import { Elysia } from 'elysia'
import { z } from 'zod'
import { liveTandingAnnounceHandler } from '../handlers/live_tanding_announce_handler'
import { liveSeniHalamanGetHandler } from '../handlers/live_seni_halaman_get_handler'
import { liveSeniPoolGetHandler } from '../handlers/live_seni_pool_get_handler'
import { liveSeniStartStopHandler } from '../handlers/live_seni_start_stop_handler'
import { liveTandingArenaGetHandler } from '../handlers/live_tanding_arena_get_handler'
import { liveTandingHalamanGetHandler } from '../handlers/live_tanding_halaman_get_handler'
import { liveTandingNilaiGetHandler } from '../handlers/live_tanding_nilai_get_handler'
import { liveTandingStartStopHandler } from '../handlers/live_tanding_start_stop_handler'
import { liveTokenGetHandler } from '../handlers/live_token_get_handler'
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

const nilaiParams = z.object({ tid: tidSchema, id: positiveId })

export const matchRoutes = new Elysia({ name: 'routes.match' })
  .group('/turnamen/:tid', (app) => app
    .resolve(resolveTournament)
    .get('/live/token', (ctx) => liveTokenGetHandler(ctx))
    .get('/live/tanding/arenas/:nomor', (ctx) => liveTandingArenaGetHandler(ctx))
    .get('/live/tanding/arenas/:nomor/:halaman', (ctx) => liveTandingHalamanGetHandler(ctx))
    .get('/live/seni/pools/:nomor', (ctx) => liveSeniPoolGetHandler(ctx))
    .get('/live/seni/pools/:nomor/:halaman', (ctx) => liveSeniHalamanGetHandler(ctx))
    .post('/live/tanding/start-stop', (ctx) => liveTandingStartStopHandler(ctx), { body: startBody })
    .post('/live/seni/start-stop', (ctx) => liveSeniStartStopHandler(ctx), { body: startBody })
    .get('/live/tanding/nilai/:id', (ctx) => liveTandingNilaiGetHandler(ctx), { params: nilaiParams })
    .post('/live/tanding/announce', (ctx) => liveTandingAnnounceHandler(ctx), { body: announceBody }),
  )
