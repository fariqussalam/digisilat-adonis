/** schedule surface. One line per route; the work happens in `src/handlers/*_handler.ts`. */
import { Elysia } from 'elysia'
import { z } from 'zod'
import {
  scheduleCommandResponseSchema,
  scheduleGenerateResponseSchema,
  seniMatchBodySchema,
  seniSettingsBodySchema,
  tandingMatchBodySchema,
  tandingSettingsBodySchema,
} from '../../shared/jadwal'
import { scheduleSeniGenerateHandler } from '../handlers/schedule_seni_generate_handler'
import { scheduleSeniGetHandler } from '../handlers/schedule_seni_get_handler'
import { scheduleSeniMatchUpdateHandler } from '../handlers/schedule_seni_match_update_handler'
import { scheduleSeniPenampilResetHandler } from '../handlers/schedule_seni_penampil_reset_handler'
import { scheduleSeniPoolGetHandler } from '../handlers/schedule_seni_pool_get_handler'
import { scheduleSeniPoolResetHandler } from '../handlers/schedule_seni_pool_reset_handler'
import { scheduleSeniPoolsGetHandler } from '../handlers/schedule_seni_pools_get_handler'
import { scheduleSeniSettingsUpdateHandler } from '../handlers/schedule_seni_settings_update_handler'
import { scheduleTandingGenerateHandler } from '../handlers/schedule_tanding_generate_handler'
import { scheduleTandingGetHandler } from '../handlers/schedule_tanding_get_handler'
import { scheduleTandingMatchUpdateHandler } from '../handlers/schedule_tanding_match_update_handler'
import { scheduleTandingResetHandler } from '../handlers/schedule_tanding_reset_handler'
import { scheduleTandingSettingsUpdateHandler } from '../handlers/schedule_tanding_settings_update_handler'
import { schedulePrintGelanggangHandler } from '../handlers/schedule_print_gelanggang_handler'
import { schedulePrintPoolAllHandler } from '../handlers/schedule_print_pool_all_handler'
import { schedulePrintPoolHandler } from '../handlers/schedule_print_pool_handler'
import { schedulePrintTandingAllHandler } from '../handlers/schedule_print_tanding_all_handler'
import { resolveTournament, tidSchema } from './context'

const matchParams = z.object({
  tid: tidSchema,
  id: z.coerce
    .number({ message: 'ID pertandingan tidak valid.' })
    .int('ID pertandingan tidak valid.')
    .positive('ID pertandingan tidak valid.'),
})

export const scheduleRoutes = new Elysia({ name: 'routes.schedule' })
  .group('/turnamen/:tid', (app) => app
    .resolve(resolveTournament)
    .get('/schedules/tanding', (ctx) => scheduleTandingGetHandler(ctx), { query: z.object({ kelas: z.string().optional() }) })
    .get('/schedules/seni', (ctx) => scheduleSeniGetHandler(ctx), { query: z.object({ kategori: z.string().optional() }) })
    .get('/schedules/seni/pools', (ctx) => scheduleSeniPoolsGetHandler(ctx))
    .get('/schedules/seni/pools/:nomor_pool', (ctx) => scheduleSeniPoolGetHandler(ctx))
    .post('/schedules/tanding/generate', (ctx) => scheduleTandingGenerateHandler(ctx), { response: scheduleGenerateResponseSchema })
    .patch('/schedules/tanding/settings', (ctx) => scheduleTandingSettingsUpdateHandler(ctx), { body: tandingSettingsBodySchema, response: scheduleCommandResponseSchema })
    .patch('/schedules/tanding/matches/:id', (ctx) => scheduleTandingMatchUpdateHandler(ctx), { params: matchParams, body: tandingMatchBodySchema, response: scheduleCommandResponseSchema })
    .post('/schedules/tanding/reset', (ctx) => scheduleTandingResetHandler(ctx), { response: scheduleCommandResponseSchema })
    .post('/schedules/seni/generate', (ctx) => scheduleSeniGenerateHandler(ctx), { response: scheduleGenerateResponseSchema })
    .patch('/schedules/seni/settings', (ctx) => scheduleSeniSettingsUpdateHandler(ctx), { body: seniSettingsBodySchema, response: scheduleCommandResponseSchema })
    .patch('/schedules/seni/matches/:id', (ctx) => scheduleSeniMatchUpdateHandler(ctx), { params: matchParams, body: seniMatchBodySchema, response: scheduleCommandResponseSchema })
    .post('/schedules/seni/reset-pool', (ctx) => scheduleSeniPoolResetHandler(ctx), { response: scheduleCommandResponseSchema })
    .post('/schedules/seni/reset-penampil', (ctx) => scheduleSeniPenampilResetHandler(ctx), { response: scheduleCommandResponseSchema })
    .get('/schedules/print/tanding-all', (ctx) => schedulePrintTandingAllHandler(ctx))
    .get('/schedules/print/gelanggang', (ctx) => schedulePrintGelanggangHandler(ctx))
    .get('/schedules/print/pool-all', (ctx) => schedulePrintPoolAllHandler(ctx))
    .get('/schedules/print/pool/:nomorPool', (ctx) => schedulePrintPoolHandler(ctx)),
  )
