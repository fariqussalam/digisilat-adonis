/** recap surface. One line per route; the work happens in `src/handlers/*_handler.ts`. */
import { Elysia } from 'elysia'
import { rekapJuaraResponseSchema, rekapMedaliResponseSchema } from '../../shared/jadwal'
import { recapJuaraHandler } from '../handlers/recap_juara_handler'
import { recapMedaliHandler } from '../handlers/recap_medali_handler'
import { recapMedaliSeniHandler } from '../handlers/recap_medali_seni_handler'
import { resolveTournament } from './context'

export const recapRoutes = new Elysia({ name: 'routes.recap' })
  .group('/turnamen/:tid', (app) => app
    .resolve(resolveTournament)
    .get('/recaps/juara', (ctx) => recapJuaraHandler(ctx), { response: rekapJuaraResponseSchema })
    .get('/recaps/medali', (ctx) => recapMedaliHandler(ctx), { response: rekapMedaliResponseSchema })
    .get('/recaps/medali-seni', (ctx) => recapMedaliSeniHandler(ctx), { response: rekapMedaliResponseSchema }),
  )
